import "server-only";
import type { AuthorMatch, AuthorProfile, LookupQuery, Paper, SearchFilters } from "@/lib/types";
import { terms, words } from "@/lib/text";
import { cleanDoi, fillFromS2, mergePapers } from "./sources";
import { checkScopus } from "./sources/keyed";
import { crossrefSearch, crossrefWork, fromOpenAlex, type OAWork } from "./sources/core";
import { getJSON } from "./sources/util";

// Search by author, co-author, title or DOI. Authors are resolved to OpenAlex
// author profiles first, so papers come from the right person rather than from
// anyone whose name appears in the text. OpenAlex covers IEEE, Springer,
// Elsevier, ACM and the rest through their DOI records; Crossref fills in
// anything OpenAlex has not linked to a profile yet.

const OA = "https://api.openalex.org";
const WORK_FIELDS =
  "id,doi,title,publication_year,authorships,abstract_inverted_index,ids,primary_location,best_oa_location,open_access,cited_by_count,type";

function oa(path: string, params: Record<string, string>) {
  const q = new URLSearchParams(params);
  if (process.env.OPENALEX_API_KEY) q.set("api_key", process.env.OPENALEX_API_KEY);
  return getJSON<{ meta?: { count?: number }; results: unknown[] }>(`${OA}${path}?${q}`);
}

/* ---------------- names ---------------- */

export function nameTokens(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s.\-']/g, " ")
    .split(/[\s.\-']+/)
    .filter(Boolean);
}

/**
 * Whether a typed name fits a full name. Some typed part must be the surname
 * (a whole token of the candidate, in any order), and every other typed part
 * must agree with a candidate token in full or as an initial:
 * "Y. LeCun", "LeCun Yann" and "yann lecun" all fit "Yann LeCun".
 */
export function nameMatches(typed: string, candidate: string): boolean {
  const q = nameTokens(typed);
  const c = nameTokens(candidate);
  if (!q.length || !c.length) return false;
  const joined = c.join("");
  return q.some((last, i) => {
    if (last.length < 2) return false;
    const hasLast = c.includes(last) || (last.length >= 4 && joined.includes(last) && q.length === 1);
    if (!hasLast) return false;
    return q.every(
      (t, j) =>
        j === i || c.some((ct) => ct === t || (t.length === 1 && ct[0] === t) || (ct.length === 1 && ct === t[0])),
    );
  });
}

/** Every typed part matches in full (not only by initial). */
function fullNameMatch(typed: string, candidate: string): boolean {
  const c = nameTokens(candidate);
  return nameTokens(typed).every((t) => c.includes(t));
}

/* ---------------- authors ---------------- */

interface OAAuthor {
  id: string;
  display_name: string;
  display_name_alternatives?: string[];
  works_count?: number;
  last_known_institutions?: { display_name?: string }[] | null;
}

const shortId = (url: string) => url.split("/").pop()!;

/** Author profiles whose name fits the typed name, most prolific first. */
export async function findProfiles(name: string): Promise<(AuthorProfile & { institutions: string[] })[]> {
  const data = await oa("/authors", {
    search: name,
    "per-page": "15",
    select: "id,display_name,display_name_alternatives,works_count,last_known_institutions",
  });
  return (
    (data.results as OAAuthor[])
      // Alternative spellings count only when the main name shares the typed surname, since
      // OpenAlex sometimes lists a co-author's name among a profile's alternatives.
      .filter(
        (a) =>
          nameMatches(name, a.display_name) ||
          ((a.display_name_alternatives ?? []).some((n) => nameMatches(name, n)) &&
            nameTokens(name).some((t) => t.length > 2 && nameTokens(a.display_name).includes(t))),
      )
      .map((a) => ({
        id: shortId(a.id),
        name: a.display_name,
        institution: a.last_known_institutions?.[0]?.display_name,
        institutions: (a.last_known_institutions ?? []).map((i) => i.display_name ?? "").filter(Boolean),
        works: a.works_count ?? 0,
        chosen: false,
        full: fullNameMatch(name, a.display_name),
      }))
      .sort((a, b) => Number(b.full) - Number(a.full) || b.works - a.works)
      .slice(0, 8)
      .map((p) => {
        const { full, ...rest } = p;
        void full;
        return rest;
      })
  );
}

/**
 * The profiles to search for one typed name when none was picked by hand: the
 * best match, plus other profiles with the same full name at one of its
 * institutions (OpenAlex sometimes splits one person into several profiles).
 * Different people who share a name stay out until picked.
 */
export function defaultProfiles(name: string, ps: (AuthorProfile & { institutions?: string[] })[]): string[] {
  if (!ps.length) return [];
  const [top, ...rest] = ps;
  const at = new Set(top.institutions ?? []);
  const same = rest.filter((p) => fullNameMatch(name, p.name) && (p.institutions ?? []).some((i) => at.has(i)));
  return [top.id, ...same.map((p) => p.id)];
}

/* ---------------- works ---------------- */

function yearFilters(f: SearchFilters): string[] {
  const out: string[] = [];
  if (f.yearFrom) out.push(`from_publication_date:${f.yearFrom}-01-01`);
  if (f.yearTo) out.push(`to_publication_date:${f.yearTo}-12-31`);
  if (f.openAccessOnly) out.push("is_oa:true");
  return out;
}

/** OpenAlex filter values cannot contain commas or pipes. */
const filterText = (s: string) => s.replace(/[,|:]/g, " ").replace(/\s+/g, " ").trim();

async function openAlexWorks(
  filters: string[],
  sort: LookupQuery["sort"],
  max = 200,
): Promise<{ works: OAWork[]; count: number }> {
  const works: OAWork[] = [];
  let count = 0;
  for (let page = 1; works.length < max; page++) {
    const params: Record<string, string> = {
      filter: ["is_paratext:false", ...filters].join(","),
      "per-page": "100",
      page: String(page),
      select: WORK_FIELDS,
    };
    if (sort === "cited") params.sort = "cited_by_count:desc";
    if (sort === "newest") params.sort = "publication_date:desc";
    const data = await oa("/works", params);
    count = data.meta?.count ?? 0;
    works.push(...(data.results as OAWork[]));
    if (data.results.length < 100) break;
  }
  return { works: works.slice(0, max), count };
}

/** Title closeness, 0-1: shared content words over the longer title's (all words when a title is only stopwords). */
export function titleSimilarity(a: string, b: string): number {
  const bag = (t: string) => new Set(terms(t).length ? terms(t) : words(t));
  const ta = bag(a);
  const tb = bag(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / Math.max(ta.size, tb.size);
}

export interface LookupResult {
  papers: Paper[];
  authors: AuthorMatch[];
  total: number;
  sources: {
    id: Paper["foundVia"][number];
    ok: boolean;
    count: number;
    error?: string;
  }[];
}

const PUBLISHER_RE: Record<string, RegExp> = {
  IEEE: /ieee|institute of electrical/i,
  Springer: /springer|nature|biomed central|\bbmc\b/i,
  Elsevier: /elsevier|cell press/i,
  ACM: /association for computing machinery|\bacm\b/i,
  Wiley: /wiley/i,
  MDPI: /mdpi/i,
  "Taylor & Francis": /taylor|routledge|informa/i,
};

/** OpenAlex publisher ids; the lineage filter also covers each publisher's imprints. */
const PUBLISHER_IDS: Record<string, string> = {
  IEEE: "P4310319808",
  Springer: "P4310319965",
  Elsevier: "P4310320990",
  ACM: "P4310319798",
  Wiley: "P4310320595",
  MDPI: "P4310310987",
  "Taylor & Francis": "P4310320547",
};

function keepPublisher(p: Paper, publisher?: string): boolean {
  if (!publisher) return true;
  if (p.label === publisher) return true;
  const re = PUBLISHER_RE[publisher];
  return re ? re.test(`${p.publisher ?? ""} ${p.venue ?? ""} ${p.doi?.startsWith("10.1109/") ? "ieee" : ""}`) : false;
}

export async function lookup(q: LookupQuery, f: SearchFilters): Promise<LookupResult> {
  const sources: LookupResult["sources"] = [];
  const note = (id: LookupResult["sources"][number]["id"], ok: boolean, count: number, error?: string) =>
    sources.push({ id, ok, count, error });
  const lists: Paper[][] = [];
  const authors: AuthorMatch[] = [];
  let total = 0;
  const title = q.title?.trim();
  // OpenAlex results are filtered by publisher in the query; Crossref results are checked here.
  const pubId = q.publisher ? PUBLISHER_IDS[q.publisher] : undefined;
  const scope = (f2: string[]) => (pubId ? [...f2, `primary_location.source.publisher_lineage:${pubId}`] : f2);
  const crossrefOnly = (list: Paper[]) => list.filter((p) => keepPublisher(p, q.publisher));

  /* DOI: one exact record. */
  const doi = cleanDoi(q.doi);
  if (doi) {
    try {
      const w = (await getJSON<OAWork>(`${OA}/works/doi:${encodeURIComponent(doi)}?select=${WORK_FIELDS}`)) as OAWork;
      const p = fromOpenAlex(w);
      if (p) lists.push([p]);
      note("openalex", true, p ? 1 : 0);
    } catch {
      try {
        const p = await crossrefWork(doi);
        if (p) lists.push([p]);
        note("crossref", true, p ? 1 : 0);
      } catch (e) {
        note("crossref", false, 0, e instanceof Error ? e.message : "not found");
      }
    }
  } else if (q.authors.length) {
    /* Authors: resolve each name to profiles, then fetch their (joint) papers. */
    const names = q.authors.map((a) => a.trim()).filter(Boolean);
    const found = await Promise.all(names.map((n) => findProfiles(n).catch(() => [])));
    names.forEach((n, i) =>
      authors.push({
        query: n,
        profiles: found[i].map((p) => ({
          id: p.id,
          name: p.name,
          institution: p.institution,
          works: p.works,
          chosen: false,
        })),
      }),
    );

    const picked = (i: number): string[] => {
      const byHand = q.pick?.[names[i]]?.filter((id) => found[i].some((p) => p.id === id));
      if (byHand?.length) return byHand;
      // With co-authors, every profile of each name is tried: the joint papers show which one is meant.
      if (names.length > 1) return found[i].map((p) => p.id);
      return defaultProfiles(names[i], found[i]);
    };
    const ids = names.map((_, i) => picked(i));

    {
      // A name with no profile is matched on the author names printed on the paper instead.
      const filters = [
        ...ids.map((x, i) =>
          x.length ? `authorships.author.id:${x.join("|")}` : `raw_author_name.search:${filterText(names[i])}`,
        ),
        ...yearFilters(f),
      ];
      if (title) filters.push(`title_and_abstract.search:${filterText(title)}`);
      try {
        const { works, count } = await openAlexWorks(scope(filters), q.sort);
        const papers = works
          .map(fromOpenAlex)
          .filter((p): p is Paper => p !== null)
          .filter((p) => names.every((n, i) => ids[i].length > 0 || p.authors.some((a) => nameMatches(n, a))));
        total = ids.every((x) => x.length) ? count : papers.length;
        lists.push(papers);
        note("openalex", true, papers.length);
        // With co-authors, keep only the profiles that really appear on the joint papers.
        if (names.length > 1) {
          const seen = new Set(
            works.flatMap((w) => (w.authorships ?? []).map((a) => shortId((a.author as { id?: string })?.id ?? ""))),
          );
          authors.forEach((m, i) =>
            m.profiles.forEach(
              (p) => (p.chosen = ids[i].includes(p.id) && (seen.has(p.id) || Boolean(q.pick?.[m.query]))),
            ),
          );
        } else authors.forEach((m, i) => m.profiles.forEach((p) => (p.chosen = ids[i].includes(p.id))));
      } catch (e) {
        note("openalex", false, 0, e instanceof Error ? e.message : "failed");
      }
    }

    // Crossref by name, only when a name has no profile or OpenAlex failed: a name alone cannot tell
    // two people apart, so it is a fallback. Kept only when every typed author is on the paper.
    if (ids.some((x) => !x.length) || !sources.some((s) => s.id === "openalex" && s.ok))
      try {
        const cr = await crossrefSearch(title, f, {
          author: names.join(" "),
          rows: 60,
        });
        const confirmed = cr.filter((p) => names.every((n) => p.authors.some((a) => nameMatches(n, a))));
        lists.push(crossrefOnly(confirmed));
        note("crossref", true, confirmed.length);
        total = Math.max(total, confirmed.length);
      } catch (e) {
        note("crossref", false, 0, e instanceof Error ? e.message : "failed");
      }
  } else if (title) {
    /* Title (or exact phrase) search. */
    const [oaRes, crRes] = await Promise.allSettled([
      openAlexWorks(scope([`title.search:${filterText(title)}`, ...yearFilters(f)]), "relevance", 50),
      crossrefSearch(title, f, { rows: 30 }),
    ]);
    if (oaRes.status === "fulfilled") {
      lists.push(oaRes.value.works.map(fromOpenAlex).filter((p): p is Paper => p !== null));
      note("openalex", true, oaRes.value.works.length);
    } else note("openalex", false, 0, "failed");
    if (crRes.status === "fulfilled") {
      lists.push(crossrefOnly(crRes.value));
      note("crossref", true, crRes.value.length);
    } else note("crossref", false, 0, "failed");
  }

  let papers = mergePapers(lists).map((p) => ({
    ...p,
    title: p.title.slice(0, 1000),
    authors: p.authors.slice(0, 100).map((a) => a.slice(0, 200)),
    abstract: p.abstract?.slice(0, 12_000),
    venue: p.venue?.slice(0, 500),
  }));

  // Score: an author or DOI match is exact; a title search is scored by how close the title is.
  const names = q.authors.filter(Boolean);
  papers = papers
    .map((p) => {
      let score = 100;
      let why = "";
      if (doi) why = "Exact DOI match.";
      else if (names.length) {
        why = names.length > 1 ? `Written together by ${names.join(" and ")}.` : `Written by ${names[0]}.`;
        if (title) {
          const sim = titleSimilarity(title, p.title);
          score = Math.round(70 + 30 * sim);
        }
      } else if (title) {
        const sim = titleSimilarity(title, p.title);
        score = Math.round(sim * 100);
        why =
          sim >= 0.95
            ? "Title matches exactly."
            : `Title shares ${Math.round(sim * 100)}% of its words with your search.`;
      }
      return { p, score, why };
    })
    .filter((x) => !title || names.length || doi || x.score >= 35)
    .sort((a, b) => {
      if (q.sort === "newest") return (b.p.year ?? 0) - (a.p.year ?? 0) || b.score - a.score;
      if (q.sort === "cited" && (names.length || doi)) return (b.p.citedBy ?? 0) - (a.p.citedBy ?? 0);
      return b.score - a.score || (b.p.citedBy ?? 0) - (a.p.citedBy ?? 0);
    })
    .slice(0, 200)
    .map(({ p, score, why }) => ({
      ...p,
      relevance: {
        score,
        level: score >= 70 ? "high" : score >= 40 ? "medium" : "low",
        why,
        aspects: [],
        method: "match",
      } satisfies Paper["relevance"],
    }));

  await fillFromS2(papers.slice(0, 60));
  await checkScopus(papers);
  return { papers, authors, total: Math.max(total, papers.length), sources };
}
