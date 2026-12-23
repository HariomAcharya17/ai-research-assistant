import { z } from "zod";
import { route } from "@/lib/server/http";
import { askTeam } from "@/lib/server/team";

export const maxDuration = 120;

const Body = z.object({
  gaps: z.array(z.object({ id: z.string().max(10), title: z.string().max(1000), explanation: z.string().max(2000), evidence: z.array(z.string().max(900)).max(6) })).min(1).max(4),
});
const Out = z.object({
  plans: z.array(z.object({ id: z.string(), experiment: z.string(), data: z.string(), measure: z.string(), ifTrue: z.string(), ifFalse: z.string(), risk: z.string() })).max(4),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async (b) => {
      const { data, model } = await askTeam({
        role: "finder",
        name: "test_plans",
        schema: Out,
        maxTokens: 2300,
        system:
          "For each research gap, design the smallest experiment that would settle it. Use the methods, datasets and values in the evidence where you can, and do not invent results.\n" +
          "experiment: what to do, with controls and number of repeated runs. data: which data and split, and why. measure: the measure, the value to beat if the evidence gives one, and the test to use. " +
          "ifTrue: what follows for the field if the gap is real. ifFalse: what follows if it is not. A statistical test needs at least 3 runs with different seeds per setting; never suggest a test on one run. Prefer public data, and say so when the data is private, such as JFT-300M. risk: the likeliest reason the experiment would mislead. Under 45 words each, in plain words. " +
          "ifTrue and ifFalse are predictions, so write them as 'would' or 'could'.",
        user: (chars) => b.gaps.map((g) => `[${g.id}] ${g.title}\n${g.explanation}\nEvidence:\n${g.evidence.map((e) => `- ${e}`).join("\n")}`).join("\n\n").slice(0, chars),
      });
      // A value to beat must come from the evidence. Numbers up to 1 can be settings such as p < 0.05.
      const plans = data.plans.flatMap((p) => {
        const gap = b.gaps.find((g) => g.id === p.id.replace(/[[\]]/g, "").trim());
        if (!gap) return [];
        const known = `${gap.title} ${gap.explanation} ${gap.evidence.join(" ")}`;
        const invented = (p.measure.match(/\d+\.\d+/g) ?? []).some((n) => Number(n) > 1 && !known.includes(n));
        return invented ? [] : [{ ...p, id: gap.id }];
      });
      return { plans, model };
    },
    { ai: true },
  );
}
