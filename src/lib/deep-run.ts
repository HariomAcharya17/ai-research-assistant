import { benchmarks, findSignals, gapStatus, REVIEW_CHECKS, toResults, type DeepFact, type DeepGap, type OutsidePaper, type Result, type Signal, type TableAxes, type TestPlan, type Verdict } from "./deep";
import type { PaperTable } from "./tables";
import { parseValue } from "./tables";
import { bm25 } from "./text";
import type { Passage } from "./types";

// Runs the deep analysis step by step. Every finished step is saved, so a run that stops
// because a free limit is used up carries on from the same place later.

export interface DeepPaper {
  id: string;
  /** Short name such as "He et al. (2016)". */
  name: string;
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
  arxivId?: string;
  pmcid?: string;
  abstract?: string;
  passages?: Passage[];
}

export interface DeepPaperState {
  tables?: PaperTable[];
  /** Text from the paper's web version, used in place of the PDF text. */
  passages?: Passage[];
  source?: string;
  url?: string;
  axes?: TableAxes[];
  axesLeft?: string[];
  /** Tables no model has managed to label yet, tried once more with another model. */
  retried?: boolean;
  facts?: DeepFact[];
}

export interface DeepEvidence {
  id: string;
  paperIds: string[];
  text: string;
  quote?: string;
  where?: string;
}

export interface DeepAnalysis {
  paperIds: string[];
  /** Papers whose full text was read; the others had only an abstract. */
  fullIds: string[];
  papers: Record<string, DeepPaperState>;
  results: Result[];
  signals: Signal[];
  evidence: DeepEvidence[];
  gaps: DeepGap[];
  /** Families that have already looked for gaps. */
  finders: string[];
  models: string[];
  /** AI output removed because it failed a check. */
  dropped: number;
  done: boolean;
  createdAt: number;
}

export const newAnalysis = (papers: DeepPaper[]): DeepAnalysis => ({
  paperIds: papers.map((p) => p.id),
  fullIds: papers.filter((p) => p.passages?.length).map((p) => p.id),
  papers: {},
  results: [],
  signals: [],
  evidence: [],
  gaps: [],
  finders: [],
  models: [],
  dropped: 0,
  done: false,
  createdAt: Date.now(),
});

type Post = <T>(path: string, body: unknown) => Promise<T>;

const TABLES_PER_CALL = 4;
const MAX_TABLES = 8;
const MAX_GAPS = 7;

/** A table as one line of text per row, headings first. */
const tableText = (t: PaperTable) =>
  [`${t.label}: ${t.caption}`, ...[...t.head, ...t.rows].map((r) => r.filter((c, i) => c && c !== r[i - 1]).join(" | "))].join("\n").slice(0, 2500);

/** Tables that look like results first. */
function usefulTables(tables: PaperTable[]): PaperTable[] {
  const score = (t: PaperTable) => {
    const text = `${t.caption} ${t.head.flat().join(" ")}`;
    return (
      (/accuracy|error|bleu|f1|map|auc|precision|recall|score|rmse|mae|dice|iou|performance|comparison|results|state-of-the-art/i.test(text) ? 4 : 0) -
      (/hyper-?parameter|architecture|notation|statistics|configuration/i.test(text) ? 4 : 0) +
      Math.min(2, t.rows.flat().filter((c) => parseValue(c)).length / 20)
    );
  };
  return [...tables].sort((a, b) => score(b) - score(a)).slice(0, MAX_TABLES);
}

/** Numbered evidence for the finders: quotes, the most telling results, and signals from the numbers. */
export function buildEvidence(papers: DeepPaper[], a: DeepAnalysis): DeepEvidence[] {
  const out: DeepEvidence[] = a.signals.map((s) => ({ id: s.id, paperIds: s.paperIds, text: `${s.title}. ${s.detail}`.slice(0, 880) }));
  const facts = papers.map((p, n) =>
    (a.papers[p.id]?.facts ?? []).map((f, i): DeepEvidence => ({
      id: `F${n + 1}.${i + 1}`,
      paperIds: [p.id],
      text: `${f.type}: "${f.quote}"`.slice(0, 880),
      quote: f.quote,
      where: `${f.section}${f.page ? `, page ${f.page}` : ""}`,
    })),
  );
  // What each paper did test, so that nobody claims it is missing just because it is not listed below.
  papers.forEach((p, n) => {
    const tested = [...new Set(benchmarks(a.results.filter((x) => x.paperId === p.id)).map((b) => b.dataset.split(":")[0]))];
    const captions = (a.papers[p.id]?.tables ?? []).map((t) => `${t.label}: ${t.caption.split(/(?<=[a-z)\d])\.\s/)[0].slice(0, 90)}`);
    if (tested.length || captions.length)
      out.push({ id: `T${n + 1}`, paperIds: [p.id], text: `Result tables cover ${tested.slice(0, 20).join(", ") || "no named dataset"}. Tables: ${captions.join("; ")}`.slice(0, 880) });
  });
  let r = 0;
  const results = papers.map((p) => {
    // Speed and size say little about who is right, so only quality measures are passed on.
    const mine = benchmarks(a.results.filter((x) => x.paperId === p.id)).filter((b) => b.better && !/latency|time/i.test(b.metric));
    // For each benchmark: the authors' best result and the best rival.
    return mine.slice(0, 7).map((b): DeepEvidence => {
      const best = b.results.find((x) => x.own);
      const first = best ?? b.results[0];
      const rival = b.results.find((x) => !x.own && x.model !== first.model && x.split === first.split);
      const show = [first, rival].filter((x): x is Result => Boolean(x));
      return {
        id: `R${++r}`,
        paperIds: [p.id],
        text: `${b.dataset}: ${show.map((x) => `${x.model}${x.own ? " (authors' method)" : ""}${x.setting ? `, ${x.setting}` : ""}, ${x.metric}${x.split ? ` on ${x.split}` : ""} ${x.raw}`).join("; ")}`.slice(0, 500),
        where: show[0].table,
      };
    });
  });
  // Answers to the same review question stand next to each other, paper by paper, so differences show.
  // Papers take turns, so a small input limit never cuts off the last one.
  const all = facts.flat();
  const byCheck = REVIEW_CHECKS.map((c) => papers.map((p) => all.filter((e) => e.paperIds[0] === p.id && e.text.startsWith(`${c.id}:`))));
  for (let k = 0; k < 3; k++) {
    for (const check of byCheck) for (const mine of check) if (mine[k]) out.push(mine[k]);
    for (const mine of results) out.push(...mine.slice(k * 2, k * 2 + 2));
  }
  return out.slice(0, 160);
}

export async function runDeep(
  papers: DeepPaper[],
  start: DeepAnalysis,
  io: { post: Post; save: (a: DeepAnalysis) => void; phase: (text: string) => void },
): Promise<DeepAnalysis> {
  let a = start;
  const set = (patch: Partial<DeepAnalysis>) => {
    a = { ...a, ...patch };
    io.save(a);
  };
  const setPaper = (id: string, patch: DeepPaperState) => set({ papers: { ...a.papers, [id]: { ...a.papers[id], ...patch } } });
  const used = (model: string) => (a.models.includes(model) ? a.models : [...a.models, model]);
  const setGap = (id: string, patch: Partial<DeepGap>) => set({ gaps: a.gaps.map((g) => (g.id === id ? { ...g, ...patch } : g)) });

  // 1. Exact tables from each paper's web version.
  let read = 0;
  await Promise.all(
    papers.map(async (p) => {
      if (!a.papers[p.id]?.tables) {
        const t = await io.post<{ tables: PaperTable[]; passages?: Passage[]; source?: string; url?: string }>("/api/deep/tables", {
          arxivId: p.arxivId,
          pmcid: p.pmcid,
          doi: p.doi,
          title: p.title,
          authors: p.authors,
        });
        const keep = usefulTables(t.tables);
        setPaper(p.id, { ...t, tables: keep, axes: [], axesLeft: keep.map((x) => x.id) });
      }
      io.phase(`Copying result tables from the papers (${++read}/${papers.length})…`);
    }),
  );

  const passagesOf = (p: DeepPaper) => a.papers[p.id]?.passages ?? p.passages ?? [];
  set({ fullIds: papers.filter((p) => passagesOf(p).length).map((p) => p.id) });

  // 2. What the tables mean, and what the text admits.
  for (const [n, p] of papers.entries()) {
    while (a.papers[p.id].axesLeft?.length) {
      const state = a.papers[p.id];
      const ids = state.axesLeft!.slice(0, TABLES_PER_CALL);
      io.phase(`Paper ${n + 1} of ${papers.length}: understanding its tables…`);
      const r = await io.post<{ axes: TableAxes[]; model: string }>("/api/deep/read", {
        job: "tables",
        title: p.title,
        turn: n + (state.retried ? 1 : 0),
        tables: state.tables!
          .filter((t) => ids.includes(t.id))
          .map((t) => ({ ...t, head: t.head.slice(0, 12).map((h) => h.map((c) => c.slice(0, 300))), rows: t.rows.slice(0, 60).map((h) => h.map((c) => c.slice(0, 300))) })),
      });
      set({ models: used(r.model) });
      const missed = ids.filter((id) => !r.axes.some((x) => x.table === id));
      const rest = state.axesLeft!.slice(TABLES_PER_CALL);
      const again = missed.length > 0 && !state.retried;
      setPaper(p.id, { axes: [...(state.axes ?? []), ...r.axes], axesLeft: again ? [...rest, ...missed] : rest, retried: state.retried || again });
    }
    if (!a.papers[p.id].facts) {
      const passages = passagesOf(p).length ? passagesOf(p) : p.abstract ? [{ id: "abs", section: "Abstract", text: p.abstract.slice(0, 4000) }] : [];
      if (!passages.length) setPaper(p.id, { facts: [] });
      else {
        io.phase(`Paper ${n + 1} of ${papers.length}: looking for limits, assumptions and claims…`);
        const r = await io.post<{ facts: Omit<DeepFact, "id">[]; dropped: number; model: string }>("/api/deep/read", {
          job: "text",
          title: p.title,
          turn: n + 1,
          passages: passages.map((x) => ({ id: x.id, section: x.section.slice(0, 120), page: x.page, text: x.text.slice(0, 4000) })),
        });
        set({ dropped: a.dropped + r.dropped, models: used(r.model) });
        setPaper(p.id, { facts: r.facts.map((f, i) => ({ id: `F${n + 1}.${i + 1}`, ...f })) });
      }
    }
  }

  // 3. The engine: line up the numbers and look for loopholes in them. No AI.
  if (!a.evidence.length) {
    io.phase("Lining up the numbers…");
    const text = (p: DeepPaper) => (passagesOf(p).length ? passagesOf(p).map((x) => x.text).join(" ") : undefined);
    const results = papers.flatMap((p) => toResults(p.id, a.papers[p.id].tables ?? [], a.papers[p.id].axes ?? [], text(p) ?? p.abstract ?? ""));
    set({ results });
    set({ signals: findSignals(papers.map((p) => ({ id: p.id, name: p.name, text: text(p), tables: a.papers[p.id].tables ?? [] })), results) });
    set({ evidence: buildEvidence(papers, a) });
  }
  const evidence = new Map(a.evidence.map((e) => [e.id, e]));
  const number = (id: string) => papers.findIndex((p) => p.id === id) + 1;

  // 4. Two finders from different makers.
  while (a.finders.length < 2 && a.evidence.length >= 3) {
    io.phase(a.finders.length ? "A second model is looking for gaps the first one missed…" : "Looking for loopholes across the papers…");
    type Found = { gaps: Omit<DeepGap, "id" | "foundBy" | "family">[]; dropped: number; model: string; family: string };
    const r = await io.post<Found>("/api/deep/find", {
      papers: papers.map((p, i) => ({ n: i + 1, title: p.title, year: p.year })),
      evidence: a.evidence.map((e) => ({ id: e.id, n: e.paperIds.map(number).filter((x) => x > 0).slice(0, 8), text: e.text })),
      avoid: a.finders,
      known: a.gaps.map((g) => g.title.slice(0, 400)),
    }).catch((e: unknown) => {
      // A second finder is a bonus. When its daily limit is spent, the gaps already found are still checked.
      if (a.gaps.length && (e as { retryAfter?: number }).retryAfter) return null;
      throw e;
    });
    if (!r) {
      set({ finders: [...a.finders, "none"] });
      continue;
    }
    // The models know the papers by number; readers know them by name.
    const named = (s: string) => s.replace(/\bpaper\s*\[?(\d)\]?(?!\d)/gi, (m, n: string) => papers[Number(n) - 1]?.name ?? m);
    const fresh = r.gaps.map((g, i): DeepGap => ({ id: `G${a.gaps.length + i + 1}`, ...g, title: named(g.title), explanation: named(g.explanation), foundBy: r.model, family: r.family }));
    // The same evidence twice means the same gap in other words.
    const kept: DeepGap[] = [...a.gaps];
    for (const g of fresh) {
      const twin = kept.some((k) => g.evidence.filter((e) => k.evidence.includes(e)).length * 2 >= new Set([...g.evidence, ...k.evidence]).size);
      if (!twin) kept.push(g);
    }
    set({ gaps: kept.slice(0, MAX_GAPS), finders: [...a.finders, r.family], dropped: a.dropped + r.dropped, models: used(r.model) });
  }

  // 5. Try to disprove each gap.
  const passages = papers.flatMap((p) => (passagesOf(p).length ? passagesOf(p) : (p.abstract ? [{ id: "abs", section: "Abstract", text: p.abstract }] : [])).map((x) => ({ paperId: p.id, text: x.text })));
  // Reviewers also see the closest tables, because a "missing" result is often in one.
  const tables = papers.flatMap((p) => (a.papers[p.id]?.tables ?? []).map((t) => ({ paperId: p.id, text: tableText(t) })));
  for (const [i, { id }] of a.gaps.entries()) {
    const gap = () => a.gaps.find((g) => g.id === id)!;
    if (!gap().outside) {
      io.phase(`Gap ${i + 1} of ${a.gaps.length}: searching for anyone who already solved it…`);
      const h = await io.post<{ papers: OutsidePaper[]; sources: string[]; found: number }>("/api/deep/hunt", {
        gap: `${gap().title} ${gap().explanation}`.slice(0, 1500),
        queries: gap().queries,
        papers: papers.map((p) => ({ doi: p.doi, arxivId: p.arxivId, title: p.title })),
      });
      setGap(id, { outside: h.papers, searched: { sources: h.sources, found: h.found }, verdicts: [] });
    }
    while (gapStatus(gap()) === "waiting") {
      const g = gap();
      io.phase(`Gap ${i + 1} of ${a.gaps.length}: reviewer ${g.verdicts!.length + 1} is trying to prove it wrong…`);
      const closest = (pool: typeof passages, n: number) => {
        const scores = bm25(`${g.title} ${g.explanation} ${g.queries.join(" ")}`, pool.map((p) => p.text));
        return pool.map((p, k) => ({ p, s: scores[k] })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).slice(0, n);
      };
      const inside = [...closest(tables, 2), ...closest(passages, 5)];
      const r = await io.post<{ verdict: Verdict }>("/api/deep/judge", {
        title: g.title.slice(0, 1000),
        explanation: g.explanation.slice(0, 2000),
        evidence: g.evidence.map((e) => evidence.get(e)).filter((e): e is DeepEvidence => Boolean(e)).map((e) => `[${e.paperIds.map((x) => papers.find((p) => p.id === x)?.name ?? "").join("; ")}] ${e.text}`.slice(0, 900)),
        inside: inside.map(({ p }) => ({ paperId: p.paperId, text: p.text.slice(0, 4000) })),
        outside: g.outside!.map((o) => ({ paperId: o.id, title: o.title, year: o.year, text: o.abstract })),
        avoid: [g.family, ...g.verdicts!.map((v) => v.family)],
        turn: g.verdicts!.length,
      });
      setGap(id, { verdicts: [...gap().verdicts!, r.verdict] });
      set({ models: used(r.verdict.model) });
    }
  }

  // 6. How to settle the gaps that survived.
  const alive = () => a.gaps.filter((g) => ["open", "partly"].includes(gapStatus(g)) && !g.plan);
  for (let tries = 0; alive().length && tries < 4; tries++) {
    io.phase("Designing an experiment for each gap that survived…");
    const batch = alive().slice(0, 3);
    const r = await io.post<{ plans: ({ id: string } & TestPlan)[]; model: string }>("/api/deep/plan", {
      gaps: batch.map((g) => ({ id: g.id, title: g.title.slice(0, 1000), explanation: g.explanation.slice(0, 2000), evidence: g.evidence.map((e) => evidence.get(e)?.text ?? "").filter(Boolean) })),
    });
    for (const { id, ...plan } of r.plans) setGap(id, { plan, planBy: r.model });
    set({ models: used(r.model) });
  }
  set({ done: true });
  return a;
}
