import { notReported } from "./evidence";
import { tableCells, type PaperTable } from "./tables";
import { normalize } from "./text";

// The project's own analysis engine. It turns table cells into results with a dataset, split and
// metric, lines up only results that can fairly be compared, and finds loopholes in the numbers.
// Everything in this file is plain code: same input, same answer, and no value can be made up.

export interface ColumnRole {
  /** Column number, counted from 1. */
  c: number;
  role: "metric" | "dataset" | "model" | "other";
  metric: string;
  dataset: string;
  split: string;
}

/** What a model says a table's rows and columns mean. It never supplies values. */
export interface TableAxes {
  table: string;
  kind: "results" | "ablation" | "hyperparameters" | "data" | "efficiency" | "other";
  rows: "model" | "dataset" | "setting" | "metric";
  dataset: string;
  split: string;
  metric: string;
  /** Row or column labels that name the authors' own method. */
  own: string[];
  columns: ColumnRole[];
}

export interface Result {
  id: string;
  paperId: string;
  tableId: string;
  table: string;
  model: string;
  /** Empty when the paper does not state it near the value. */
  dataset: string;
  split: string;
  metric: string;
  /** Extra condition, such as the pre-training data the row belongs to. */
  setting?: string;
  raw: string;
  value: number;
  spread?: number;
  own: boolean;
  /** Where the value sits, so a reader can find it. */
  rowLabel: string;
  column: string;
}

/**
 * What an expert reviewer checks in every paper. Each paper is asked the same questions,
 * so the answers can be laid side by side. `find` holds words used to locate the passages.
 */
export const REVIEW_CHECKS = [
  { id: "confounded", ask: "Which things were changed together with the main idea, such as training recipe, augmentation, schedule, size or data?", find: "training recipe augmentation epochs schedule optimizer differs from original compared changed regularization" },
  { id: "baselines", ask: "Were baselines retrained under the same conditions, or were their numbers copied from other papers or implementations?", find: "baseline results reported from original paper our implementation reproduced retrained same settings fair comparison" },
  { id: "tuning", ask: "How were settings chosen, and on which split? Could the reported data have been used for tuning?", find: "hyperparameters selected tuned validation set grid search chosen best checkpoint early stopping" },
  { id: "data", ask: "What data was used, including extra or private data, filtering, duplicates and overlap between training and test?", find: "dataset pre-trained private additional data overlap duplicates removed samples participants images training test split" },
  { id: "loses", ask: "Where does the method lose, fail, or gain nothing?", find: "worse underperforms fails lower than degrade does not improve overfitting inferior limited gain" },
  { id: "depends", ask: "Which conditions do the results depend on, such as scale, resolution, compute, domain or language?", find: "only when requires large scale sufficient depends on resolution compute hardware sensitive to" },
  { id: "explained", ask: "What explanation do the authors give without testing it?", find: "we hypothesize we believe we conjecture may be because possibly suggests that might explain intuition" },
  { id: "claim", ask: "What is the broadest claim the authors make?", find: "we show demonstrates state-of-the-art outperforms generalizes superior conclude in conclusion" },
  { id: "open", ask: "What do the authors say is not solved or left for later?", find: "future work remains open limitation challenge not explored leave we did not further study" },
] as const;
export type ReviewCheck = (typeof REVIEW_CHECKS)[number]["id"];

export interface DeepFact {
  id: string;
  type: ReviewCheck;
  text: string;
  quote: string;
  passageId: string;
  page?: number;
  section: string;
}

export interface Signal {
  id: string;
  type: "conflict" | "thin-margin" | "no-spread" | "single-dataset" | "no-shared-benchmark" | "no-code";
  title: string;
  detail: string;
  paperIds: string[];
  resultIds: string[];
}

export type GapStatus = "open" | "partly" | "solved" | "unsupported";

export interface Verdict {
  model: string;
  family: string;
  /** Whether the evidence really supports the gap. */
  supported: boolean;
  status: "open" | "partly" | "solved";
  /** The passage or outside paper that answers the gap. Only set when its quote was found word for word. */
  answeredBy?: { kind: "inside" | "outside"; paperId: string; quote: string };
  why: string;
}

export interface OutsidePaper {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  url?: string;
  abstract: string;
  cites: boolean;
}

export interface TestPlan {
  experiment: string;
  data: string;
  measure: string;
  ifTrue: string;
  ifFalse: string;
  risk: string;
}

export interface DeepGap {
  id: string;
  kind: string;
  title: string;
  explanation: string;
  evidence: string[];
  queries: string[];
  foundBy: string;
  family: string;
  outside?: OutsidePaper[];
  searched?: { sources: string[]; found: number };
  verdicts?: Verdict[];
  plan?: TestPlan;
  planBy?: string;
}

const squash = (s: string) => normalize(s).replace(/[\s-]/g, "");

/** Whether every word of a label is really in the text it is said to come from. */
export function labelInText(label: string, text: string): boolean {
  const flat = squash(text);
  const parts = normalize(label.replace(/[-/_@]/g, " ")).split(" ").filter(Boolean);
  return parts.length > 0 && parts.every((p) => flat.includes(p));
}

const DATASET_ALIASES: [RegExp, string][] = [
  [/^(imagenet(1k|2012|ilsvrc(2012)?)?|ilsvrc(2012)?(imagenet)?|ilsvrc12)$/, "imagenet"],
  [/^(ms|microsoft)?coco(2017)?$/, "coco"],
  [/^cifar10$/, "cifar10"],
  [/^cifar100$/, "cifar100"],
];

export function canonDataset(name: string): string {
  const s = squash(name.replace(/\b(the|data ?sets?|benchmark|corpus|test set|validation set|(?:image )?classification|object detection|(?:instance |semantic )?segmentation|results?)\b/gi, ""));
  return DATASET_ALIASES.find(([re]) => re.test(s))?.[1] ?? s;
}

export function canonMetric(name: string): string {
  return squash(
    name
      .replace(/\berrs?\b\.?/gi, "error")
      .replace(/\berror rates?\b/gi, "error")
      .replace(/\baccs?\b\.?/gi, "accuracy")
      .replace(/\bf-?1[ -]?scores?\b/gi, "f1")
      .replace(/\bscores?\b|\(%\)|%|[↑↓]/gi, ""),
  );
}

/**
 * The measure and value used to line results up. Top-1 accuracy is plain accuracy, and an
 * error rate in percent is 100 minus accuracy, by definition. Nothing else is converted.
 */
export function comparable(r: Pick<Result, "metric" | "value">): { measure: string; value: number } {
  // Only plain names are merged. "Top-5 localization error" or "robust accuracy" is something else and keeps its own name.
  const m = canonMetric(r.metric).replace(/^(imagenet|in)1k(?=top|accuracy|error)/, "");
  const percent = r.value > 0 && r.value < 100;
  if (/^top5(classification|test|validation|val)?accuracy$/.test(m)) return { measure: "top-5 accuracy", value: r.value };
  if (/^top5(classification|test|validation|val)?error$/.test(m) && percent) return { measure: "top-5 accuracy", value: 100 - r.value };
  if (/^(top1|classification|test|validation|val|overall)?accuracy$|^top1$/.test(m)) return { measure: "accuracy", value: r.value };
  if (/^(top1|classification|test|validation|val)?error$/.test(m) && percent) return { measure: "accuracy", value: 100 - r.value };
  return { measure: m, value: r.value };
}

/** Measures that can never be negative or above 100, on either the 0-1 or the percent scale. */
const isShare = (metric: string) =>
  /accuracy|^(top[15])?error$|top[15].*error|^f1|bleu|rouge|^map|^ap$|auroc|^auc|precision|recall|sensitivity|specificity|iou|dice/.test(canonMetric(metric));

/** A split is believed only when the table or its caption names it. */
function statedSplit(split: string, near: string): string {
  const s = canonSplit(split);
  if (!s) return "";
  if (s === "validation") return /\b(val|valid|validation|dev|development|minival)\b/i.test(near) ? split.trim() : "";
  if (s === "test") return /\btest(ing)?[ -]?(set|split|data|images)?\b/i.test(near.replace(/crop testing|test(?:ing)?[ -]time|scale testing/gi, "")) ? split.trim() : "";
  return labelInText(split, near) ? split.trim() : "";
}

export function canonSplit(name: string): string {
  const s = squash(name);
  if (/^(val|valid|validation|dev|development)(set)?$/.test(s)) return "validation";
  if (/^test(set|ing)?$/.test(s)) return "test";
  return s;
}

const canonModel = (name: string) => squash(name.replace(/\((?:19|20)\d\d\)|\bet al\.?.*$|[*†‡§]/g, ""));

/** true: higher is better. false: lower is better. null: unknown, so no winner is named. */
export function higherIsBetter(metric: string): boolean | null {
  const m = canonMetric(metric);
  if (/error|loss|rmse|\bmae|mae$|mse|wer|cer|fid|perplexity|ppl|latency|time|distance|eer/.test(m)) return false;
  if (/accuracy|f1|bleu|rouge|map|auc|auroc|precision|recall|sensitivity|specificity|iou|dice|psnr|ssim|ndcg|exactmatch|^em$|^r2$|top1$|top5$|mrr|kappa/.test(m)) return true;
  return null;
}

/** Combine exact table cells with checked labels. Labels that are not in the paper are left out. */
export function toResults(paperId: string, tables: PaperTable[], axes: TableAxes[], paperText: string): Result[] {
  const out: Result[] = [];
  for (const t of tables) {
    const a = axes.find((x) => x.table === t.id);
    if (!a || (a.kind !== "results" && a.kind !== "ablation")) continue;
    const near = [t.label, t.caption, ...t.head.flat(), ...t.rows.map((r) => r[0])].join(" ");
    const checked = (s: string) => (s.trim() && !/^(data ?sets?|tasks?|benchmarks?|data|models?|methods?|metrics?|splits?)$/i.test(s.trim()) && (labelInText(s, near) || labelInText(s, paperText)) ? s.trim() : "");
    const own = new Set(a.own.map(squash).filter((s) => s.length > 1));
    const isOwn = (label: string) => [...own].some((o) => squash(label) === o || squash(label).endsWith(o));
    // When the authors' method names sit in the headings, the columns are methods and the rows are datasets.
    const cells = tableCells(t);
    const inHead = new Set(cells.map((c) => c.column)).size && [...new Set(cells.map((c) => c.column))].filter(isOwn).length;
    const inRows = [...new Set(cells.map((c) => c.rowLabel))].filter(isOwn).length;
    const sideways = inHead > 0 && inRows === 0;
    const from = out.length;
    // A column of "accuracy" with a value such as 6002 was labelled wrongly, so none of it is used.
    const wrong = new Set<number>();
    for (const cell of cells) {
      const given = a.columns.find((c) => c.c === cell.col + 1);
      const col = given && sideways ? { ...given, role: "model" as const, dataset: "" } : given;
      if (!col || col.role === "other") continue;
      const metric = checked(col.metric) || checked(a.metric) || (a.rows === "metric" ? cell.rowLabel : "");
      if (!metric) continue;
      if (isShare(metric) && (cell.value > 100 || cell.value < 0)) wrong.add(cell.col);
      const parts = cell.rowLabel.split(" / ");
      const model = col.role === "model" ? cell.column : a.rows === "dataset" ? "" : cell.rowLabel;
      // A table of datasets against metrics describes the authors' method; its name is not in the cell.
      if (!model) continue;
      // A column inside a named dataset, such as one class of PASCAL VOC 2007, keeps both names,
      // so it is never lined up with the same class of another dataset.
      const [whole, part] = [checked(a.dataset), checked(col.dataset)];
      const inside = whole && part && !canonDataset(part).includes(canonDataset(whole)) ? `${whole}: ${part}` : part;
      const dataset = inside || ((a.rows === "dataset" || sideways) && col.role === "model" ? parts.at(-1)! : checked(a.dataset));
      out.push({
        id: `${paperId}#${t.id}.${cell.row}.${cell.col}`,
        paperId,
        tableId: t.id,
        table: t.label,
        model,
        dataset,
        split: statedSplit(col.split, near) || statedSplit(a.split, near),
        metric,
        ...((a.rows === "dataset" || sideways) && parts.length > 1 ? { setting: parts.slice(0, -1).join(" / ") } : {}),
        raw: cell.raw,
        value: cell.value,
        ...(cell.spread !== undefined ? { spread: cell.spread } : {}),
        own: isOwn(model),
        rowLabel: cell.rowLabel,
        column: cell.column,
      });
    }
    if (wrong.size) out.splice(from, out.length, ...out.slice(from).filter((r) => !wrong.has(Number(r.id.split(".").at(-1)))));
    // Two columns with the same labels hold different things, such as mAP@.5 and mAP@[.5, .95].
    // The heading is added to the measure so that they are never lined up with each other.
    const meanings = new Map<string, Set<string>>();
    const meaning = (r: Result) => [r.model, r.setting, canonDataset(r.dataset), canonSplit(r.split), canonMetric(r.metric)].join("|");
    for (const r of out.slice(from)) meanings.set(meaning(r), (meanings.get(meaning(r)) ?? new Set()).add(r.column));
    const mixed = new Set([...meanings].filter(([, cols]) => cols.size > 1).map(([k]) => k.split("|").slice(2).join("|")));
    for (const r of out.slice(from)) {
      if (mixed.has(meaning(r).split("|").slice(2).join("|"))) r.metric = `${r.metric} (${r.column})`;
    }
  }
  return out;
}

export interface Benchmark {
  key: string;
  dataset: string;
  metric: string;
  better: "higher" | "lower" | null;
  /** Every result states the same split, so the values can fairly be compared. */
  sameSplit: boolean;
  results: Result[];
  paperIds: string[];
}

/** Group results that share a dataset and a measure, and note whether the split is the same. */
export function benchmarks(results: Result[]): Benchmark[] {
  const map = new Map<string, Benchmark>();
  for (const r of results) {
    if (!r.dataset || !r.metric) continue;
    const { measure } = comparable(r);
    const key = `${canonDataset(r.dataset)}|${measure}`;
    const dir = higherIsBetter(measure);
    const b = map.get(key) ?? { key, dataset: r.dataset, metric: /accuracy/.test(measure) ? measure : r.metric, better: dir === null ? null : dir ? "higher" : "lower", sameSplit: true, results: [], paperIds: [] };
    b.results.push(r);
    if (!b.paperIds.includes(r.paperId)) b.paperIds.push(r.paperId);
    map.set(key, b);
  }
  for (const b of map.values()) {
    const splits = new Set(b.results.map((r) => canonSplit(r.split)));
    b.sameSplit = splits.size === 1 && !splits.has("");
    if (b.better) b.results.sort((x, y) => (b.better === "higher" ? 1 : -1) * (comparable(y).value - comparable(x).value));
  }
  return [...map.values()].sort((a, b) => b.paperIds.length - a.paperIds.length || b.results.length - a.results.length);
}

const decimals = (raw: string) => /\.(\d+)/.exec(raw)?.[1].length ?? 0;

export interface SignalPaper {
  id: string;
  name: string;
  /** Whole loaded text; undefined when only the abstract was available. */
  text?: string;
  tables: PaperTable[];
}

/** Loopholes that can be proven from the numbers and text alone. */
export function findSignals(papers: SignalPaper[], results: Result[]): Signal[] {
  const out: Omit<Signal, "id">[] = [];
  const name = (id: string) => papers.find((p) => p.id === id)?.name ?? id;
  const groups = benchmarks(results);
  const where = (b: Benchmark) => `${b.dataset}, ${b.metric}`;

  for (const b of groups) {
    // The same model with different values in different papers.
    const byModel = new Map<string, Result[]>();
    for (const r of b.results) {
      // Only results with the same split wording are set against each other.
      const key = `${canonModel(r.model)}|${canonSplit(r.split)}`;
      byModel.set(key, [...(byModel.get(key) ?? []), r]);
    }
    for (const [model, rs] of byModel) {
      if (model.split("|")[0].length < 4) continue;
      const pair = rs.flatMap((x) => rs.filter((y) => x.paperId < y.paperId).map((y) => [x, y] as const));
      // Every value one paper gives must differ from every value the other gives, beyond rounding.
      const ids = [...new Set(rs.map((r) => r.paperId))];
      if (ids.length < 2) continue;
      const differ = pair.every(([x, y]) => {
        const [p, q] = [comparable(x).value, comparable(y).value];
        // 0.85 and 85 are the same value on two scales, not a conflict.
        return p > 1.5 === q > 1.5 && Math.abs(p - q) > 1.01 * 10 ** -Math.min(decimals(x.raw), decimals(y.raw));
      });
      if (!differ) continue;
      const seen = ids.map((id) => rs.find((r) => r.paperId === id)!);
      out.push({
        type: "conflict",
        title: `${seen[0].model}: papers report different values on ${where(b)}`,
        detail: `${seen.map((r) => `${r.metric} ${r.raw} in ${name(r.paperId)} (${r.table})`).join("; ")}. ${seen[0].split ? "" : "The papers do not state the split next to these values. "}The training or test setup may differ, so a comparison that mixes these values is not safe.`,
        paperIds: ids,
        resultIds: seen.map((r) => r.id),
      });
    }
    // A claimed lead that is very small and has no spread.
    for (const id of b.better ? b.paperIds : []) {
      const paper = papers.find((p) => p.id === id);
      // Papers that report uncertainty anywhere are not accused of leaving it out.
      if (!paper?.text || !notReported("uncertainty", paper.text) || results.some((r) => r.paperId === id && r.spread !== undefined)) continue;
      const mine = b.results.filter((r) => r.paperId === id);
      const best = mine.find((r) => r.own);
      // A fair rival sits in the same table and column.
      const rival = best && mine.find((r) => !r.own && r.tableId === best.tableId && r.column === best.column);
      if (!best || !rival || best.spread !== undefined || rival.spread !== undefined) continue;
      const lead = higherIsBetter(best.metric) ? best.value - rival.value : rival.value - best.value;
      if (lead <= 0 || rival.value === 0 || lead / Math.abs(rival.value) >= 0.01) continue;
      const shown = lead.toFixed(Math.max(decimals(best.raw), decimals(rival.raw)));
      out.push({
        type: "thin-margin",
        title: `Lead of only ${shown} on ${where(b)}, with no spread in the table`,
        detail: `${name(id)}, ${best.table}: ${best.model} ${best.raw} against ${rival.model} ${rival.raw}. Without repeated runs or a ± value, the table cannot show whether this lead is more than chance.`,
        paperIds: [id],
        resultIds: [best.id, rival.id],
      });
    }
  }

  const withResults = papers.filter((p) => results.some((r) => r.paperId === p.id));
  const noSpread = withResults.filter((p) => p.text && !results.some((r) => r.paperId === p.id && r.spread !== undefined) && notReported("uncertainty", p.text));
  if (noSpread.length)
    out.push({
      type: "no-spread",
      title: `No measure of uncertainty found in ${noSpread.length} of ${withResults.length} papers with result tables`,
      detail: `${noSpread.map((p) => p.name).join("; ")}. Neither the loaded text nor the result tables give a ± value, standard deviation, confidence interval or significance test.`,
      paperIds: noSpread.map((p) => p.id),
      resultIds: [],
    });
  for (const p of withResults) {
    const sets = new Set(results.filter((r) => r.paperId === p.id && r.dataset).map((r) => canonDataset(r.dataset)));
    if (sets.size === 1)
      out.push({
        type: "single-dataset",
        title: `Result tables cover one dataset only: ${results.find((r) => r.paperId === p.id && r.dataset)!.dataset}`,
        detail: `${p.name}: every result that could be read from its tables is on this dataset. Results in figures or text are not counted.`,
        paperIds: [p.id],
        resultIds: [],
      });
  }
  // Said only when no dataset of one paper's tables is even named in the other paper.
  const pairs = withResults.flatMap((x, i) => withResults.slice(i + 1).map((y) => [x, y] as const));
  const sets = (id: string) => [...new Set(results.filter((r) => r.paperId === id && r.dataset).map((r) => r.dataset))];
  const apart = pairs.filter(([x, y]) => {
    const [p, q] = [sets(x.id), sets(y.id)];
    if (!p.length || !q.length || !x.text || !y.text) return false;
    const met = (names: string[], text: string) => names.some((n) => {
        const key = canonDataset(n.split(":")[0]);
        return !key || squash(text).includes(key);
      });
    return !met(p, y.text) && !met(q, x.text);
  });
  if (apart.length)
    out.push({
      type: "no-shared-benchmark",
      title: `${apart.length} of ${pairs.length} pairs of papers have no dataset in common`,
      detail: `${apart.slice(0, 4).map(([x, y]) => `${x.name} and ${y.name}`).join("; ")}${apart.length > 4 ? "; and others" : ""}. No dataset in one paper's result tables is named in the other paper, so their methods have not been compared on the same data.`,
      paperIds: [...new Set(apart.flat().map((p) => p.id))],
      resultIds: [],
    });
  const noCode = papers.filter((p) => p.text && notReported("code", p.text));
  if (noCode.length)
    out.push({
      type: "no-code",
      title: `No mention of shared code in ${noCode.length} of ${papers.filter((p) => p.text).length} papers read in full`,
      detail: `${noCode.map((p) => p.name).join("; ")}. Code may still exist on a website the text does not name.`,
      paperIds: noCode.map((p) => p.id),
      resultIds: [],
    });
  // Thin margins can be many: keep the smallest number that still shows the pattern.
  let thin = 0;
  return out.filter((s) => s.type !== "thin-margin" || ++thin <= 4).map((s, i) => ({ id: `S${i + 1}`, ...s }));
}

/** The final standing of a gap from independent judges. The harshest supported verdict wins. */
export function gapStatus(gap: Pick<DeepGap, "verdicts">): GapStatus | "waiting" {
  const v = gap.verdicts ?? [];
  if (v.some((x) => !x.supported)) return "unsupported";
  if (v.some((x) => x.status === "solved" && x.answeredBy)) return "solved";
  // One reviewer is not enough to call a gap open.
  if (v.length < 2) return "waiting";
  return v.some((x) => x.status !== "open" && x.answeredBy) ? "partly" : "open";
}
