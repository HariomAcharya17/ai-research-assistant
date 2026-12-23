import "server-only";
import type { OutsidePaper } from "@/lib/deep";
import { bm25 } from "@/lib/text";
import type { Paper } from "@/lib/types";
import { ADAPTERS, cleanDoi, getJSON, mergePapers, titleKey } from "./sources";
import { fromOpenAlex, type OAWork } from "./sources/core";

// Looks for work that already answers a gap: first among papers that cite the chosen ones, then everywhere.

const SELECT = "id,doi,title,publication_year,authorships,abstract_inverted_index,ids,primary_location,best_oa_location,open_access,cited_by_count,type";

function openAlex(filter: string, extra: Record<string, string>) {
  const params = new URLSearchParams({ filter, ...extra });
  if (process.env.OPENALEX_API_KEY) params.set("api_key", process.env.OPENALEX_API_KEY);
  return getJSON<{ results: OAWork[] }>(`https://api.openalex.org/works?${params}`);
}

const idCache = new Map<string, string | null>();

async function workIds(papers: { doi?: string; arxivId?: string }[]): Promise<string[]> {
  const dois = [...new Set(papers.flatMap((p) => [cleanDoi(p.doi)?.toLowerCase(), p.arxivId ? `10.48550/arxiv.${p.arxivId.toLowerCase()}` : undefined]).filter((d): d is string => Boolean(d) && !/[|,]/.test(d!)))];
  const todo = dois.filter((d) => !idCache.has(d));
  if (todo.length) {
    const { results } = await openAlex(`doi:${todo.join("|")}`, { select: "id,doi", "per-page": "50" });
    for (const d of todo) idCache.set(d, results.find((w) => cleanDoi(w.doi)?.toLowerCase() === d)?.id.split("/").pop() ?? null);
  }
  return dois.map((d) => idCache.get(d)).filter((x): x is string => Boolean(x));
}

export async function hunt(input: {
  gap: string;
  queries: string[];
  papers: { doi?: string; arxivId?: string; title: string }[];
}): Promise<{ papers: OutsidePaper[]; sources: string[]; found: number }> {
  const sources = new Set<string>();
  const cites = new Set<string>();
  const own = new Set(input.papers.map((p) => titleKey(p.title)));
  const wide = ADAPTERS.filter((a) => ["openalex", "semanticscholar", "arxiv", "europepmc"].includes(a.id));

  const citing = async () => {
    const ids = await workIds(input.papers);
    if (!ids.length) return [];
    const lists = await Promise.allSettled(
      input.queries.map((q) =>
        openAlex(`cites:${ids.join("|")},title_and_abstract.search:${q.replace(/[,|:"!]/g, " ")}`, { select: SELECT, "per-page": "15" }),
      ),
    );
    if (lists.some((l) => l.status === "fulfilled")) sources.add("papers that cite these");
    const found = lists.flatMap((l) => (l.status === "fulfilled" ? l.value.results : [])).map(fromOpenAlex).filter((p): p is Paper => p !== null);
    found.forEach((p) => cites.add(titleKey(p.title)));
    return found;
  };
  const search = async () => {
    const names: Record<string, string> = { openalex: "OpenAlex", semanticscholar: "Semantic Scholar", arxiv: "arXiv", europepmc: "Europe PMC" };
    const jobs = wide.flatMap((a) => input.queries.slice(0, a.id === "openalex" ? 3 : 1).map((q) => ({ a, q })));
    const res = await Promise.allSettled(jobs.map(({ a, q }) => a.search(q, {})));
    return res.map((r, i) => {
      if (r.status !== "fulfilled") return [];
      sources.add(names[jobs[i].a.id]);
      return r.value;
    });
  };
  const [near, lists] = await Promise.all([citing().catch(() => []), search()]);
  const all = mergePapers([near, ...lists]).filter((p) => p.abstract && p.abstract.length > 120 && !own.has(titleKey(p.title)));
  const text = `${input.gap} ${input.queries.join(" ")}`;
  const scores = bm25(text, all.map((p) => `${p.title}. ${p.abstract}`));
  // A paper that cites the chosen ones is more likely to answer their gap.
  const ranked = all.map((p, i) => ({ p, s: scores[i] * (cites.has(titleKey(p.title)) ? 1.25 : 1) })).sort((a, b) => b.s - a.s);
  return {
    found: all.length,
    sources: [...sources],
    papers: ranked.slice(0, 8).map(({ p }) => ({
      id: p.id,
      title: p.title.slice(0, 400),
      authors: p.authors.slice(0, 6),
      year: p.year,
      url: p.doi ? `https://doi.org/${p.doi}` : p.url,
      abstract: p.abstract!.slice(0, 2500),
      cites: cites.has(titleKey(p.title)),
    })),
  };
}
