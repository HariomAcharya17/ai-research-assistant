import { z } from "zod";
import { route } from "@/lib/server/http";
import { checkOfficialSite } from "@/lib/server/venues";

export const maxDuration = 60;

const Body = z.object({ id: z.string().min(1).max(60) });

export async function POST(req: Request) {
  return route(req, Body, async (b) => checkOfficialSite(b.id), { ai: true });
}
