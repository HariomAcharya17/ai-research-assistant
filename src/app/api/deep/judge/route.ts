import { z } from "zod";
import type { Verdict } from "@/lib/deep";
import { verifiedQuote } from "@/lib/evidence";
import { route } from "@/lib/server/http";
import { askTeam } from "@/lib/server/team";

export const maxDuration = 120;

const Body = z.object({
  title: z.string().max(1000),
  explanation: z.string().max(2000),
  evidence: z.array(z.string().max(900)).min(1).max(6),
  /** Passages of the chosen papers closest to the gap. */
  inside: z.array(z.object({ paperId: z.string().max(300), text: z.string().max(4000) })).max(8),
  /** Papers found by searching for a solution. */
  outside: z.array(z.object({ paperId: z.string().max(300), title: z.string().max(400), year: z.number().optional(), text: z.string().max(2500) })).max(8),
  avoid: z.array(z.string().max(60)).max(6).default([]),
  turn: z.number().int().min(0).default(0),
});

const Out = z.object({
  // Written first, so that the verdict follows from the reasoning.
  why: z.string(),
  flaw: z.enum(["none", "misreads-evidence", "wrong-reasoning", "not-comparable", "too-vague"]),
  status: z.enum(["open", "partly", "solved"]),
  answeredBy: z.string(),
  quote: z.string(),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async (b) => {
      const { data, model, family } = await askTeam({
        role: "judge",
        avoid: b.avoid,
        turn: b.turn,
        name: "gap_verdict",
        schema: Out,
        maxTokens: 900,
        system:
          "You are a sceptical reviewer. Someone claims the research gap below exists. Try hard to prove them wrong.\n" +
          "First check the claim itself, and set flaw:\n" +
          "misreads-evidence: the claim says something the evidence or a passage contradicts, or says that a paper did not test or report something when the evidence does not show that it is missing. wrong-reasoning: a step does not follow, for example it calls two statements a " +
          "conflict when both can be true. not-comparable: the point needs results from different datasets, splits or measures to be compared. " +
          "too-vague: it only asks for a unified framework, more standard reporting or more work, and no single experiment could settle it. none: the claim holds.\n" +
          "It is NOT a flaw that no source mentions the gap: a gap nobody has discussed is still a gap. It is also not a flaw that the evidence is short.\n" +
          "status: solved if a source below clearly answers the gap, partly if a source answers some of it, open if none does. Being on the same topic is not enough.\n" +
          "If solved or partly: answeredBy is that source's id (I1, O2...), and quote is 8-40 words copied word for word from it, as one unbroken stretch, that show it. " +
          "If open, leave both empty. why: two or three plain sentences that weigh the claim against the evidence, then name the flaw, or say what you checked and why the claim still stands. Use only the text below.",
        user: (chars) => {
          const fixed = `Claimed gap: ${b.title}\nReasoning: ${b.explanation}\n\nEvidence given:\n${b.evidence.map((e) => `- ${e}`).join("\n")}\n\n`;
          // Tables get more room than prose: a cut-off table hides the very rows that answer the claim.
          const isTable = (text: string) => /^Table\b.*\n/.test(text);
          const tables = b.inside.filter((p) => isTable(p.text)).length;
          const left = Math.min(chars, 30_000) - fixed.length - 400 - tables * 1300;
          const room = Math.max(260, Math.floor(left / Math.max(1, b.inside.length - tables + b.outside.length)) - 130);
          return (
            fixed +
            `Passages from the same papers:\n${b.inside.map((p, i) => `[I${i + 1}] ${p.text.slice(0, isTable(p.text) ? 1300 : room)}`).join("\n")}\n\n` +
            `Other papers found by searching:\n${b.outside.map((p, i) => `[O${i + 1}] ${p.title.slice(0, 120)}${p.year ? ` (${p.year})` : ""}: ${p.text.slice(0, room)}`).join("\n")}`
          );
        },
      });
      const m = /^\[?([IO])(\d+)\]?$/.exec(data.answeredBy.trim());
      const source = m ? (m[1] === "I" ? b.inside : b.outside)[Number(m[2]) - 1] : undefined;
      const quote = source ? verifiedQuote(source.text, data.quote) : null;
      const verdict: Verdict = {
        model,
        family,
        supported: data.flaw === "none",
        // "Solved" needs proof: without a real quote the gap stays open.
        status: data.status !== "open" && quote ? data.status : "open",
        ...(data.status !== "open" && quote && source ? { answeredBy: { kind: m![1] === "I" ? "inside" : "outside", paperId: source.paperId, quote } } : {}),
        why: data.why,
      };
      return { verdict };
    },
    { ai: true },
  );
}
