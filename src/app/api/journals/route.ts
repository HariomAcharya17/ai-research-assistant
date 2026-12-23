import { z } from "zod";
import { route } from "@/lib/server/http";
import { journalsFor } from "@/lib/server/venues";

export const maxDuration = 60;

const Body = z.object({ topic: z.string().trim().min(3).max(200) });

export async function POST(req: Request) {
  return route(req, Body, async (b) => journalsFor(b.topic), { ai: true });
}
