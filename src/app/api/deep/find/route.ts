import { z } from "zod";
import { route } from "@/lib/server/http";
import { askTeam } from "@/lib/server/team";

export const maxDuration = 120;

const Body = z.object({
  papers: z.array(z.object({ n: z.number().int(), title: z.string().max(1000), year: z.number().optional() })).min(2).max(8),
  /** Checked evidence, each with an id: quotes (F), results (R) and signals from the numbers (S). */
  evidence: z.array(z.object({ id: z.string().max(12), n: z.array(z.number().int()).max(8), text: z.string().max(900) })).min(3).max(160),
  avoid: z.array(z.string().max(60)).max(6).default([]),
  /** Gaps already found, so a second finder looks elsewhere. */
  known: z.array(z.string().max(400)).max(12).default([]),
});

const KINDS = ["contradiction", "untested-condition", "missing-comparison", "hidden-assumption", "overclaim", "data-problem", "real-world"] as const;
const Out = z.object({
  gaps: z
    .array(
      z.object({
        kind: z.enum(KINDS),
        title: z.string(),
        explanation: z.string(),
        evidence: z.array(z.string()).max(6),
        queries: z.array(z.string()).max(3),
      }),
    )
    .max(5),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async (b) => {
      const { data, model, family } = await askTeam({
        role: "finder",
        avoid: b.avoid,
        name: "research_loopholes",
        schema: Out,
        maxTokens: 2300,
        system:
          "You are a senior researcher looking for real loopholes in a set of papers. You get only checked evidence: quotes (F) answering the same review questions for every paper, " +
          "exact table results (R) facts computed from the numbers (S) and lists of what each paper tested (T). " +
          "The evidence is only an extract of each paper. Never claim that a paper did not test, compare, report or control something because you do not see it here: say it only when a quote admits it, or an S or T entry shows it.\n" +
          "Find up to 5 specific, important gaps that appear only when the evidence from the papers is put together or read critically: results that conflict, " +
          "a condition under which a method is claimed to work but was not shown to, an assumption in one paper that another paper's evidence weakens, a claim stronger than " +
          "its evidence, a fair comparison nobody made, a data problem such as leakage or bias, or a mismatch with real use.\n" +
          "Good example of the level wanted: 'Paper 1 and 2 both credit depth for the gain, but 2 changed the training schedule at the same time, so the gain cannot be assigned to depth.' " +
          "Read the answers to each review question across the papers, and ask what the difference does to their conclusions.\n" +
          "Every gap must be one that a single, concrete experiment or analysis could settle. Never propose a unified framework, standard reporting or similar.\n" +
          "A paper that uses a different dataset or measure is not a contradiction. A well-known property of a method is not a gap.\n" +
          "Do not write general advice such as 'more datasets are needed' or 'improve efficiency'. Name the exact methods, datasets, conditions and numbers. " +
          "Use only facts in the evidence, and copy numbers exactly.\n" +
          "title: one precise sentence. explanation: the reasoning step by step, under 90 words, saying why it matters. evidence: the ids it rests on, at least 2, or 1 for an overclaim. " +
          "queries: 2 or 3 literature searches of 4-9 words that would find a paper that ALREADY solved this. If the evidence supports fewer gaps, return fewer.",
        user: (chars) => {
          const head = `Papers:\n${b.papers.map((p) => `[${p.n}] ${p.title.slice(0, 160)}${p.year ? ` (${p.year})` : ""}`).join("\n")}${
            b.known.length ? `\n\nAlready found, look for different ones:\n${b.known.map((k) => `- ${k}`).join("\n")}` : ""
          }\n\nEvidence:\n`;
          let text = head;
          for (const e of b.evidence) {
            const line = `${e.id} [${e.n.join(",")}] ${e.text}\n`;
            if (text.length + line.length > chars) break;
            text += line;
          }
          return text;
        },
      });
      const ids = new Map(b.evidence.map((e) => [e.id, e]));
      let dropped = 0;
      const gaps = data.gaps.flatMap((g) => {
        const evidence = [...new Set(g.evidence)].filter((id) => ids.has(id));
        const queries = g.queries.map((q) => q.trim().slice(0, 200)).filter((q) => q.length > 5);
        const enough = evidence.length >= (g.kind === "overclaim" ? 1 : 2) || evidence.some((id) => id.startsWith("S"));
        // Every number in the text must be in the evidence it cites.
        const source = ` ${evidence.map((id) => ids.get(id)!.text).join(" ")} ${b.papers.map((p) => `${p.title} ${p.year ?? ""}`).join(" ")} `;
        // Evidence ids such as (F3.3) are listed separately, so they are taken out of the wording.
        const clean = (s: string) => s.replace(/\s*[([](?:[FRST]\d+(?:\.\d+)?[,;\s]*(?:and\s+)?)+[)\]]/g, "").replace(/\b[FRT]\d+(?:\.\d+)?\b/g, "the evidence").trim();
        const [title, explanation] = [clean(g.title), clean(g.explanation)];
        const numbers = `${title} ${explanation}`.match(/\d+\.\d+/g) ?? [];
        if (!enough || !queries.length || numbers.some((n) => !source.includes(n))) {
          dropped++;
          return [];
        }
        return [{ kind: g.kind, title, explanation, evidence, queries }];
      });
      return { gaps, dropped, model, family };
    },
    { ai: true },
  );
}
