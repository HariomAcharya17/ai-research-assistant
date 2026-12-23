import { z } from "zod";
import { aiJSON, AIError } from "@/lib/server/groq";
import { PaperInput, route } from "@/lib/server/http";
import { claimWarning } from "@/lib/evidence";
import { selectPassages } from "@/lib/passages";
import type { Claim, Summary } from "@/lib/types";

export const maxDuration = 90;

const Body = z.object({
  paper: PaperInput,
  passages: z
    .array(z.object({ id: z.string().max(20), section: z.string().max(120), page: z.number().optional(), text: z.string().max(4000) }))
    .max(500)
    .optional(),
});

const ClaimOut = z.object({ text: z.string(), refs: z.array(z.string()).max(6) });
const Out = z.object({
  researchQuestion: ClaimOut,
  methods: z.array(ClaimOut).max(6),
  findings: z.array(ClaimOut).max(6),
  limitations: z.array(ClaimOut).max(6),
  contributions: z.array(ClaimOut).max(5),
  conclusions: z.array(ClaimOut).max(4),
  inferred: z.array(z.object({ text: z.string(), reasoning: z.string(), refs: z.array(z.string()).max(6) })).max(3),
});

export async function POST(req: Request) {
  return route(
    req,
    Body,
    async ({ paper, passages }) => {
      const basis: Summary["basis"] = passages?.length ? "fulltext" : "abstract";
      const source =
        basis === "fulltext"
          ? selectPassages(passages!, 12_500)
          : paper.abstract
            ? [{ id: "abs", section: "Abstract", text: paper.abstract }]
            : [];
      if (!source.length) throw new AIError("This paper has no abstract or full text to read. Upload its PDF.", 422);

      const ids = new Set(source.map((p) => p.id));
      const text = source.map((p) => `[${p.id}] (${p.section}) ${p.text}`).join("\n\n");

      const out = await aiJSON({
        tier: "smart",
        name: "paper_summary",
        schema: Out,
        maxTokens: 2300,
        effort: "medium",
        system:
          "You explain academic papers accurately to a researcher. Use ONLY the passages given. " +
          "Every claim must cite the passage ids it comes from in \"refs\" (e.g. [\"p4\"]). Never cite an id that is not listed. " +
          "researchQuestion: the problem or question the paper addresses. methods: how they did it (data, model, design). " +
          "findings: main results, with numbers when the text gives them. limitations: ONLY limitations the authors state themselves; " +
          "return an empty list if the passages state none. contributions: what the authors say is new or contributed. " +
          "conclusions: what the authors conclude. Do not add your own opinions to any of these lists. " +
          "inferred: up to 3 things a careful reader can infer that the authors do NOT say themselves; give the reasoning and " +
          "the passages it rests on. Copy numbers exactly as written. Keep each claim under 35 words.",
        user: `Paper: ${paper.title}${paper.year ? ` (${paper.year})` : ""}\n\nPassages:\n${text}`,
      });

      const textOf = new Map(source.map((p) => [p.id, p.text]));
      const clean = (c: Claim): Claim => {
        const refs = c.refs.filter((r) => ids.has(r));
        const warning = claimWarning(c.text, refs.map((r) => textOf.get(r) ?? ""));
        return { text: c.text, refs, ...(warning ? { warning } : {}) };
      };
      const summary: Summary = {
        basis,
        researchQuestion: clean(out.researchQuestion),
        methods: out.methods.map(clean),
        findings: out.findings.map(clean),
        // A stated limitation with no valid source passage cannot be checked, so it is dropped.
        limitations: out.limitations.map(clean).filter((c) => c.refs.length > 0),
        contributions: out.contributions.map(clean).filter((c) => c.refs.length > 0),
        conclusions: out.conclusions.map(clean).filter((c) => c.refs.length > 0),
        inferred: out.inferred.map((c) => ({ ...clean(c), reasoning: c.reasoning })).filter((c) => c.refs.length > 0),
        createdAt: Date.now(),
      };
      return { summary, usedPassages: source.map((p) => p.id) };
    },
    { ai: true },
  );
}
