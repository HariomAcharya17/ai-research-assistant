import { z } from "zod";
import { AIError } from "@/lib/server/groq";
import { route } from "@/lib/server/http";
import { hunt } from "@/lib/server/hunt";

export const maxDuration = 60;

const Body = z.object({
  gap: z.string().min(5).max(1500),
  queries: z.array(z.string().min(3).max(200)).min(1).max(3),
  papers: z.array(z.object({ doi: z.string().max(300).optional(), arxivId: z.string().max(40).optional(), title: z.string().max(1000) })).min(1).max(8),
});

export async function POST(req: Request) {
  return route(req, Body, async (b) => {
    const r = await hunt(b);
    // A gap must never look unsolved only because the search was down.
    if (!r.sources.length) throw new AIError("The literature databases did not answer. Try again in a minute.", 503, 20);
    return r;
  });
}
