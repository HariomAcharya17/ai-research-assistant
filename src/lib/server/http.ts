import "server-only";
import { z } from "zod";
import { AIError } from "./groq";

// Small helpers shared by the API routes: body validation, error mapping and a
// per-IP rate limit that keeps a public deployment inside the free AI quota.

const buckets = new Map<string, { count: number; reset: number }>();
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = Number(process.env.AI_REQUESTS_PER_10_MIN ?? 60);

function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

export function rateLimited(req: Request): boolean {
  const ip = clientIp(req);
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || b.reset < now) {
    buckets.set(ip, { count: 1, reset: now + WINDOW_MS });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
    return false;
  }
  b.count++;
  return b.count > LIMIT;
}

/** A request the AI provider turned away for being busy used no quota, so it is not counted. */
function uncount(req: Request) {
  const b = buckets.get(clientIp(req));
  if (b && b.count > 0) b.count--;
}

const secondsLeft = (req: Request) => Math.max(1, Math.ceil(((buckets.get(clientIp(req))?.reset ?? 0) - Date.now()) / 1000));

const FIELD_NAMES: Record<string, string> = {
  idea: "The research idea",
  text: "The text",
  queries: "The search queries",
  papers: "The paper list",
  items: "The reference list",
  authors: "The search",
  topic: "The topic",
};

/** Turn a Zod issue into a sentence a user can act on. Exported for tests. */
export function describeIssue(issue: z.core.$ZodIssue | undefined): string {
  if (!issue) return "The request was not valid.";
  const field = FIELD_NAMES[String(issue.path[0] ?? "")] ?? "A field";
  if (issue.code === "too_small") {
    const min = Number(issue.minimum);
    return issue.origin === "string"
      ? `${field} is too short: write at least ${min} characters.`
      : `${field} needs at least ${min} item${min === 1 ? "" : "s"}.`;
  }
  if (issue.code === "too_big") {
    const max = Number(issue.maximum);
    return issue.origin === "string"
      ? `${field} is too long: keep it under ${max.toLocaleString("en-US")} characters.`
      : `${field} has too many items (at most ${max}).`;
  }
  return `${field} is not valid: ${issue.message}`;
}

export function jsonError(message: string, status: number, retryAfter?: number) {
  return Response.json({ error: message, ...(retryAfter ? { retryAfter } : {}) }, { status });
}

export async function route<T extends z.ZodType>(
  req: Request,
  schema: T,
  handler: (body: z.infer<T>) => Promise<unknown>,
  opts: { ai?: boolean } = {},
): Promise<Response> {
  if (opts.ai && rateLimited(req)) return jsonError("Too many requests. Please wait a few minutes.", 429, secondsLeft(req));
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return jsonError("Invalid JSON body", 400);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return jsonError(describeIssue(parsed.error.issues[0]), 400);
  try {
    return Response.json(await handler(parsed.data));
  } catch (e) {
    if (opts.ai && e instanceof AIError && e.status === 429) uncount(req);
    if (e instanceof AIError) return jsonError(e.message, e.status, e.retryAfter);
    console.error(e);
    return jsonError(e instanceof Error ? e.message : "Something went wrong", 500);
  }
}

/** The subset of Paper fields the routes accept from the client. */
export const PaperInput = z.object({
  id: z.string().max(300),
  title: z.string().max(1000),
  authors: z.array(z.string().max(200)).max(100).default([]),
  year: z.number().int().optional(),
  abstract: z.string().max(12_000).optional(),
  doi: z.string().max(300).optional(),
  venue: z.string().max(500).optional(),
});
