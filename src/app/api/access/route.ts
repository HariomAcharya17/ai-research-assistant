import { z } from "zod";
import { findOpenCopies } from "@/lib/server/access";
import { route } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z.object({
  doi: z.string().max(300).optional(),
  title: z.string().min(1).max(1000),
  abstract: z.string().max(1000).optional(),
  arxivId: z.string().max(40).optional(),
  authors: z.array(z.string().max(200)).max(100).default([]),
});

export async function POST(req: Request) {
  return route(req, Body, findOpenCopies);
}
