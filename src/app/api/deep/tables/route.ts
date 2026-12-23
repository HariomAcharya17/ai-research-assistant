import { z } from "zod";
import { route } from "@/lib/server/http";
import { findTables } from "@/lib/server/tables";

export const maxDuration = 90;

const Body = z.object({
  arxivId: z.string().max(40).optional(),
  pmcid: z.string().max(20).optional(),
  doi: z.string().max(300).optional(),
  title: z.string().min(1).max(1000),
  authors: z.array(z.string().max(200)).max(100).default([]),
});

export async function POST(req: Request) {
  return route(req, Body, findTables);
}
