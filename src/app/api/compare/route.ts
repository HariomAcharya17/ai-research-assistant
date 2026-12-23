import { z } from "zod";
import { overclaims, unsupportedNumbers, verifiedQuote } from "@/lib/evidence";
import { aiJSON } from "@/lib/server/groq";
import { route } from "@/lib/server/http";
import { provenByQuotes } from "@/lib/server/verify";
import { COMPARE_DIMENSIONS, type CompareDimension, type ComparedFact, type Comparison } from "@/lib/types";

export const maxDuration = 90;

/** Characters of paper text sent in total, so one request fits the free per-minute token limit. */
const TOTAL_CHARS = 11_500;

const Body = z.object({
  papers: z
    .array(
      z.object({
        id: z.string().max(300),
        title: z.string().max(1000),
        year: z.number().optional(),
        basis: z.enum(["fulltext", "abstract"]),
        text: z.string().max(12_000),
      }),
    )
    .min(2)
    .max(4),
});

const Fact = z.object({ text: z.string(), quote: z.string() });
const Out = z.object({
  papers: z
    .array(z.object({ n: z.number().int(), objective: Fact, method: Fact, data: Fact, results: Fact, limitations: Fact }))
    .max(4),
  relations: z
    .array(
      z.object({
        kind: z.enum(["agreement", "contradiction", "complementary"]),
        point: z.string(),
        evidence: z.array(z.object({ n: z.number().int(), quote: z.string() })).max(4),
      }),
    )
    .max(6),
  questions: z
    .array(z.object({ question: z.string(), reasoning: z.string(), evidence: z.array(z.object({ n: z.number().int(), quote: z.string() })).max(3) }))
    .max(3),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async ({ papers }) => {
      const share = Math.floor(TOTAL_CHARS / papers.length);
      const texts = papers.map((p) => p.text.slice(0, share));
      const out = await aiJSON({
        tier: "smart",
        name: "paper_comparison",
        schema: Out,
        maxTokens: 2700,
        effort: "low",
        system:
          "You compare research papers for a researcher, using ONLY the text given for each paper.\n" +
          "papers: for every paper give objective, method, data (datasets, participants or materials), results and limitations " +
          "(only those the authors state). Each has text (under 25 words) and quote: 6-25 words copied word for word from THAT paper's " +
          "text as ONE unbroken stretch: never join sentences and never use \"...\". Pick the single most telling sentence. text may only say what that quote says: no extra facts or numbers. If the text does not say, use empty strings for both.\n" +
          "relations: points where papers agree, contradict each other, or complement each other. Each needs an exact quote from at least " +
          "two different papers. Different datasets or tasks are not a contradiction. Return none rather than force one.\n" +
          "questions: up to 3 open research questions the set raises. Phrase each as a question. You see only part of each paper, so never state " +
          "that something was not done or is missing. Rest each on an exact quote, preferably where authors name a limit or an open problem.",
        user: papers.map((p, i) => `[${i + 1}] ${p.title}${p.year ? ` (${p.year})` : ""}\n${texts[i]}`).join("\n\n"),
      });

      let dropped = 0;
      const check = (i: number, f?: { text: string; quote: string }): ComparedFact => {
        if (!f?.text.trim()) return null;
        const quote = verifiedQuote(papers[i].text, f.quote);
        if (!quote) {
          dropped++;
          return null;
        }
        // When the summary goes further than its quote, the authors' own words are shown instead.
        const beyond = unsupportedNumbers(f.text, [quote]).length > 0 || overclaims(f.text, quote);
        return beyond ? { text: quote, quote, verbatim: true } : { text: f.text, quote };
      };

      const checked = (evidence: { n: number; quote: string }[]) =>
        evidence.flatMap((e) => {
          const paper = papers[e.n - 1];
          const quote = paper && verifiedQuote(paper.text, e.quote);
          return quote ? [{ paperId: paper.id, quote }] : [];
        });

      const draft: Comparison = {
        papers: papers.map((p, i) => {
          const row = out.papers.find((r) => r.n === i + 1);
          const facts = Object.fromEntries(COMPARE_DIMENSIONS.map((d) => [d.id, check(i, row?.[d.id])])) as Record<CompareDimension, ComparedFact>;
          return { id: p.id, basis: p.basis, facts };
        }),
        relations: out.relations.flatMap((r) => {
          const evidence = checked(r.evidence);
          // A relation between papers needs checked words from at least two of them, and no figures of its own.
          const figures = unsupportedNumbers(r.point, evidence.map((e) => e.quote));
          if (new Set(evidence.map((e) => e.paperId)).size < 2 || figures.length) {
            dropped++;
            return [];
          }
          return [{ kind: r.kind, point: r.point, evidence }];
        }),
        questions: out.questions.flatMap((q) => {
          const evidence = checked(q.evidence);
          if (!evidence.length) {
            dropped++;
            return [];
          }
          return [{ question: q.question, reasoning: q.reasoning, evidence }];
        }),
        dropped,
        createdAt: Date.now(),
      };
      // Second reading: wording its quote does not prove is replaced by the quote; unproven relations are removed.
      const facts = draft.papers.flatMap((p) => COMPARE_DIMENSIONS.map((d) => p.facts[d.id]).filter((f) => f && !f.verbatim)) as NonNullable<ComparedFact>[];
      const proven = await provenByQuotes([
        ...facts.map((f) => ({ statement: f.text, quotes: [f.quote] })),
        ...draft.relations.map((r) => ({ statement: r.point, quotes: r.evidence.map((e) => e.quote) })),
      ]);
      facts.forEach((f, i) => {
        if (!proven[i]) Object.assign(f, { text: f.quote, verbatim: true });
      });
      const relations = draft.relations.filter((_, i) => proven[facts.length + i]);
      const comparison: Comparison = { ...draft, relations, dropped: draft.dropped + draft.relations.length - relations.length };
      return { comparison };
    },
    { ai: true },
  );
}
