import { z } from "zod";
import { route } from "@/lib/server/http";
import { lookup } from "@/lib/server/lookup";

export const maxDuration = 60;

const Body = z
  .object({
    authors: z.array(z.string().trim().min(2).max(120)).max(6).default([]),
    title: z.string().trim().max(500).optional(),
    doi: z.string().trim().max(300).optional(),
    publisher: z.string().trim().max(40).optional(),
    sort: z.enum(["cited", "newest", "relevance"]).default("cited"),
    pick: z.record(z.string(), z.array(z.string().regex(/^A\d+$/)).max(10)).optional(),
    filters: z
      .object({
        yearFrom: z.number().int().min(1900).max(2100).optional(),
        yearTo: z.number().int().min(1900).max(2100).optional(),
        openAccessOnly: z.boolean().optional(),
      })
      .default({}),
  })
  .refine((b) => b.authors.length > 0 || Boolean(b.title) || Boolean(b.doi), {
    message: "enter an author, a title or a DOI",
    path: ["authors"],
  });

export async function POST(req: Request) {
  return route(req, Body, async ({ filters, ...q }) => {
    return lookup(q, filters);
  });
}
