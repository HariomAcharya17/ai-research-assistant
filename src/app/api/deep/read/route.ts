import { z } from "zod";
import { REVIEW_CHECKS, type DeepFact, type ReviewCheck, type TableAxes } from "@/lib/deep";
import { overclaims, unsupportedNumbers, verifiedQuote } from "@/lib/evidence";
import { route } from "@/lib/server/http";
import { askTeam } from "@/lib/server/team";
import { bm25 } from "@/lib/text";
import type { Passage } from "@/lib/types";

export const maxDuration = 120;

// Two reading jobs for one paper: what its tables mean, and what its text admits, assumes and claims.

const Table = z.object({
  id: z.string().max(10),
  label: z.string().max(80),
  caption: z.string().max(1000),
  head: z.array(z.array(z.string().max(300)).max(40)).max(12),
  rows: z.array(z.array(z.string().max(300)).max(40)).max(200),
});
const Body = z.discriminatedUnion("job", [
  z.object({ job: z.literal("tables"), title: z.string().max(1000), turn: z.number().int().min(0).default(0), tables: z.array(Table).min(1).max(8) }),
  z.object({
    job: z.literal("text"),
    title: z.string().max(1000),
    turn: z.number().int().min(0).default(0),
    passages: z.array(z.object({ id: z.string().max(20), section: z.string().max(120), page: z.number().optional(), text: z.string().max(4000) })).min(1).max(400),
  }),
]);

const Axes = z.object({
  tables: z
    .array(
      z.object({
        table: z.string(),
        kind: z.enum(["results", "ablation", "hyperparameters", "data", "efficiency", "other"]),
        rows: z.enum(["model", "dataset", "setting", "metric"]),
        dataset: z.string(),
        split: z.string(),
        metric: z.string(),
        own: z.array(z.string()).max(12),
        columns: z.array(z.object({ c: z.number().int(), role: z.enum(["metric", "dataset", "model", "other"]), metric: z.string(), dataset: z.string(), split: z.string() })).max(40),
      }),
    )
    .max(8),
});

const Facts = z.object({
  facts: z.array(z.object({ type: z.enum(REVIEW_CHECKS.map((c) => c.id) as [ReviewCheck, ...ReviewCheck[]]), text: z.string(), quote: z.string() })).max(18),
});

/** The passages that best match each review question, taken in turns until the space is used. */
function passagesForReview(passages: Passage[], budget: number): Passage[] {
  const texts = passages.map((p) => `${p.section}. ${p.text}`);
  const ranked = REVIEW_CHECKS.map((c) => {
    const s = bm25(c.find, texts);
    return passages.map((_, i) => i).filter((i) => s[i] > 0).sort((a, b) => s[b] - s[a]);
  });
  const picked = new Set<number>();
  let used = 0;
  for (let k = 0; k < 12; k++)
    for (const list of ranked) {
      const i = list[k];
      if (i === undefined || picked.has(i) || used + texts[i].length > budget) continue;
      picked.add(i);
      used += texts[i].length + 10;
    }
  return [...picked].sort((a, b) => a - b).map((i) => passages[i]);
}

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async (b) => {
      if (b.job === "tables") {
        const { data, model } = await askTeam({
          role: "reader",
          turn: b.turn,
          name: "table_axes",
          schema: Axes,
          maxTokens: 2600,
          system:
            "You label tables from a research paper so that code can read their numbers. Never output any values.\n" +
            "For each table give: kind; rows (what each row is: model means a method or system, setting means a configuration or ablation variant); " +
            "dataset, split and metric when ONE applies to the whole table, else an empty string; own: exact row or column labels that name the " +
            "authors' own method; and columns: for each column number that holds numbers, its role.\n" +
            "Column roles: metric (the column is a measure), dataset (the column is a dataset or task, the measure is the table's), model (the column is a method), other (parameters, cost, year, index).\n" +
            "In each column give the metric, dataset and split that apply to it, or empty strings. Copy names as the paper writes them in the caption or headers. " +
            "Metric means the measure only, without the dataset name, such as BLEU, accuracy or top-1 error. Split means validation, test, test-dev and so on. If something is not stated, use an empty string. Never guess.",
          user: (chars) => {
            const each = Math.floor((Math.min(chars, 24_000) - 300) / b.tables.length);
            return (
              `Paper: ${b.title.slice(0, 300)}\n\n` +
              b.tables
                .map((t) => {
                  const columns = t.head[0].map((_, i) => `${i + 1}: ${[...new Set(t.head.map((h) => h[i]).filter(Boolean))].join(" / ") || "(no heading)"}`).join(" | ");
                  const labels = [...new Set(t.rows.map((r) => r.slice(0, 2).join(" / ").slice(0, 60)))].slice(0, 30).join("; ");
                  return `[${t.id}] ${t.label}: ${t.caption}\nColumns: ${columns}\nFirst row: ${t.rows[0].join(" | ")}\nRow labels: ${labels}`.slice(0, each);
                })
                .join("\n\n")
            );
          },
        });
        // Models may write "[t3]" or "Table 3" for t3.
        const axes = data.tables.flatMap((x): TableAxes[] => {
          const name = x.table.replace(/[[\]]/g, "").trim().toLowerCase();
          const same = b.tables.filter((t) => t.id === name || t.label.toLowerCase() === name);
          return same.length === 1 ? [{ ...x, table: same[0].id }] : [];
        });
        return { axes, model };
      }

      const { data, model } = await askTeam({
        role: "reader",
        turn: b.turn,
        name: "paper_facts",
        schema: Facts,
        maxTokens: 2600,
        system:
          "You are a demanding peer reviewer reading a paper, using ONLY the passages given. Answer these questions with exact quotes:\n" +
          REVIEW_CHECKS.map((c) => `${c.id}: ${c.ask}`).join("\n") +
          "\nGive up to 18 facts, at most 3 per question, and skip a question the passages do not answer. Prefer specific sentences with conditions, numbers or " +
          "admissions over general ones. Each has quote: 8-40 words copied word for word as one unbroken stretch, and text: a plain paraphrase under 25 words " +
          "that adds nothing to the quote.",
        user: (chars) =>
          `Paper: ${b.title.slice(0, 300)}\n\n${passagesForReview(b.passages, Math.min(chars, 45_000) - 2200)
            .map((p) => `(${p.section}) ${p.text}`)
            .join("\n\n")}`.slice(0, chars),
      });
      let dropped = 0;
      const seen = new Set<string>();
      const facts = data.facts.flatMap((f): Omit<DeepFact, "id">[] => {
        for (const p of b.passages) {
          const quote = verifiedQuote(p.text, f.quote);
          if (!quote) continue;
          if (seen.has(quote)) return [];
          seen.add(quote);
          const beyond = unsupportedNumbers(f.text, [quote]).length > 0 || overclaims(f.text, quote);
          return [{ type: f.type, text: beyond ? quote : f.text, quote, passageId: p.id, page: p.page, section: p.section }];
        }
        dropped++;
        return [];
      });
      return { facts, dropped, model };
    },
    { ai: true },
  );
}
