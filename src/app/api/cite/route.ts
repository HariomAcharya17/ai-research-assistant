import { z } from "zod";
import { route } from "@/lib/server/http";
import { decodeEntities } from "@/lib/text";
import { CITATION_STYLES } from "@/lib/types";
import { formatReference, fromCslJson, splitName, type RefData } from "@/lib/citeformat";

export const maxDuration = 60;

// Citations come from the DOI registration agencies (Crossref, DataCite) through
// doi.org content negotiation, so the details are the publisher-registered ones.
// Items without a DOI are formatted locally and marked as unverified.

const STYLE_IDS = CITATION_STYLES.map((s) => s.id) as [string, ...string[]];

const Body = z.object({
  style: z.enum([...STYLE_IDS, "bibtex"]),
  items: z
    .array(
      z.object({
        id: z.string().max(300),
        doi: z.string().max(300).optional(),
        title: z.string().max(1000),
        authors: z.array(z.string().max(200)).max(100).default([]),
        year: z.number().optional(),
        venue: z.string().max(500).optional(),
        url: z.string().max(2000).optional(),
      }),
    )
    .min(1)
    .max(100),
});

const cache = new Map<string, string>();

/** GET from doi.org, retrying once on a transient failure (rate limit, 5xx, network). */
async function doiFetch(doi: string, accept: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://doi.org/${encodeURI(doi)}`, {
        headers: { Accept: accept, "User-Agent": "ai-research-assistant/0.2" },
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const text = (await res.text()).trim();
        return text && !/^<!doctype|<html/i.test(text) ? text : null;
      }
      if (res.status !== 429 && res.status < 500) return null;
    } catch {
      /* network error or timeout: retry once */
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
  }
  return null;
}

async function fromDoi(doi: string, style: string): Promise<string | null> {
  const key = `${style}|${doi.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let text: string | null;
  if (style === "vancouver") {
    // doi.org has no Vancouver style: format the registry's own CSL-JSON record here.
    const raw = await doiFetch(doi, "application/vnd.citationstyles.csl+json");
    let data: RefData | null = null;
    try {
      data = raw ? fromCslJson(JSON.parse(raw)) : null;
    } catch {
      data = null;
    }
    text = data ? formatReference({ ...data, doi: data.doi ?? doi }, style) : null;
  } else {
    const accept = style === "bibtex" ? "application/x-bibtex" : `text/x-bibliography; style=${style}; locale=en-US`;
    text = await doiFetch(doi, accept);
    // Numeric styles come back as "[1]..."; the page numbers the list itself.
    if (text && style === "ieee") text = text.replace(/^\[\d+\]\s*/, "");
    // Records with an empty editor list come back as "Edited by , 2022."
    if (text && style !== "bibtex") text = text.replace(/\s*Edited by\s*[,.]\s*/g, " ").replace(/ {2,}/g, " ");
  }
  if (!text) return null;
  if (cache.size > 2000) cache.clear();
  cache.set(key, text);
  return text;
}

function fallback(it: z.infer<typeof Body>["items"][number], style: string): string {
  return formatReference(
    {
      authors: it.authors.map(splitName),
      title: it.title,
      year: it.year,
      container: it.venue,
      doi: it.doi,
      url: it.url,
    },
    style,
  );
}

export async function POST(req: Request) {
  return route(req, Body, async ({ style, items }) => {
    const results: { id: string; text: string; verified: boolean }[] = new Array(items.length);
    let next = 0;
    // Six requests at a time is polite to doi.org and fast enough.
    await Promise.all(
      Array.from({ length: Math.min(6, items.length) }, async () => {
        while (next < items.length) {
          const i = next++;
          const it = items[i];
          const raw = it.doi ? await fromDoi(it.doi, style) : null;
          results[i] = raw
            ? { id: it.id, text: style === "bibtex" ? raw : decodeEntities(raw), verified: true }
            : { id: it.id, text: fallback(it, style), verified: false };
        }
      }),
    );
    return { citations: results };
  });
}
