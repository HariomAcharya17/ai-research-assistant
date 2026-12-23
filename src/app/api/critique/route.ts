import { z } from "zod";
import { notReported, overclaims, REPORTING_CHECKS, unsupportedNumbers, verifiedQuote } from "@/lib/evidence";
import { selectPassages } from "@/lib/passages";
import { aiJSON, AIError } from "@/lib/server/groq";
import { PaperInput, route } from "@/lib/server/http";
import { provenByQuotes } from "@/lib/server/verify";
import { CRITIQUE_ASPECTS, type Critique, type CritiqueAspect, type CritiquePoint } from "@/lib/types";

export const maxDuration = 90;

const Body = z.object({
  paper: PaperInput,
  passages: z
    .array(z.object({ id: z.string().max(20), section: z.string().max(120), page: z.number().optional(), text: z.string().max(4000) }))
    .max(500)
    .optional(),
});

const ASPECTS = CRITIQUE_ASPECTS.map((a) => a.id) as [CritiqueAspect, ...CritiqueAspect[]];

const Out = z.object({
  points: z
    .array(
      z.object({
        aspect: z.enum(ASPECTS),
        observation: z.string(),
        reasoning: z.string(),
        quote: z.string(),
        notReported: z.enum(["none", "code", "uncertainty", "power", "ethics"]),
      }),
    )
    .max(9),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async ({ paper, passages }) => {
      const basis: Critique["basis"] = passages?.length ? "fulltext" : "abstract";
      const all = passages?.length ? passages : paper.abstract ? [{ id: "abs", section: "Abstract", text: paper.abstract }] : [];
      if (!all.length) throw new AIError("This paper has no abstract or full text to read. Upload its PDF.", 422);
      const read = basis === "fulltext" ? selectPassages(all, 12_500) : all;

      const out = await aiJSON({
        tier: "smart",
        name: "paper_critique",
        schema: Out,
        maxTokens: 2200,
        effort: "medium",
        system:
          "You are a careful, fair peer reviewer. Point out real limitations and methodological weaknesses, using ONLY the passages given. " +
          "Aspects: sample (sample size), bias (dataset or selection bias), assumptions (validity of assumptions), " +
          "generalisability, reproducibility, unaddressed (questions left open). At most 2 points per aspect; skip an aspect with no evidence.\n" +
          "Every point needs evidence of one kind:\n" +
          "- quote: an exact quote (8-40 words) copied word for word, as one unbroken stretch without \"...\", from one passage that shows the weakness. Set notReported to \"none\".\n" +
          (basis === "fulltext"
            ? "- or notReported, with quote as an empty string, when the paper reports no shared code (code), no statistical uncertainty " +
              "(uncertainty), no sample size justification (power) or no ethics approval (ethics), and that matters for this kind of study. " +
              "The full text is then searched. Nothing else may be called missing.\n"
            : "Only the abstract is available, so never claim that something is missing from the paper: always give a quote.\n") +
          "You see only part of the paper. Never write that something is missing, limited to, or only done one way next to a quote, " +
          "unless the quote itself says so. Prefer limitations the authors admit. " +
          "observation: a close paraphrase of what the quote itself says, adding nothing. reasoning: the judgement, meaning why that limits the conclusions. No unsupported criticism. Keep each under 40 words.",
        user: `Paper: ${paper.title}${paper.year ? ` (${paper.year})` : ""}\n\nPassages:\n${read.map((p) => `[${p.id}] (${p.section}) ${p.text}`).join("\n\n")}`,
      });

      // "Not reported" is checked against everything we hold, not only the passages the model saw.
      const text = all.map((p) => p.text).join(" ");
      const candidates = out.points.flatMap((p): CritiquePoint[] => {
        const base = { aspect: p.aspect, observation: p.observation, reasoning: p.reasoning };
        if (!p.quote.trim()) {
          if (basis !== "fulltext" || p.notReported === "none" || !notReported(p.notReported, text)) return [];
          const { statement, terms } = REPORTING_CHECKS[p.notReported];
          return [{ ...base, observation: statement, evidence: { kind: "absent", terms: [...terms] } }];
        }
        for (const x of all) {
          const quote = verifiedQuote(x.text, p.quote);
          if (!quote) continue;
          if (overclaims(p.observation, quote) || unsupportedNumbers(p.observation, [quote]).length) return [];
          return [{ ...base, evidence: { kind: "quoted", quote, passageId: x.id, page: x.page, section: x.section } }];
        }
        return [];
      });
      const quoted = candidates.flatMap((p) => (p.evidence.kind === "quoted" ? [{ statement: p.observation, quotes: [p.evidence.quote] }] : []));
      const proven = await provenByQuotes(quoted);
      let q = 0;
      const points = candidates.filter((p) => p.evidence.kind === "absent" || proven[q++]);
      const critique: Critique = { basis, points, dropped: out.points.length - points.length, createdAt: Date.now() };
      return { critique };
    },
    { ai: true },
  );
}
