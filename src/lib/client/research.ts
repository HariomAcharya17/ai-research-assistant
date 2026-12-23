"use client";

import { toast } from "sonner";
import { selectPassages } from "@/lib/passages";
import type { AccessReport, AuthorMatch, Comparison, Critique, Gaps, LookupQuery, Paper, Passage, Relevance, SourceId, Summary } from "@/lib/types";
import { post } from "./api";
import { getProject, useStore, type FullText, type Project } from "./store";

const update = (id: string, patch: Partial<Project> | ((p: Project) => Partial<Project>)) =>
  useStore.getState().update(id, patch);

const setStep = (id: string, step: keyof Project["steps"], state: Project["steps"]["plan"]["state"], detail?: string) =>
  update(id, (p) => ({ steps: { ...p.steps, [step]: { state, detail } } }));

const level = (score: number): Relevance["level"] => (score >= 70 ? "high" : score >= 40 ? "medium" : "low");

/** Papers the user cited, read or analysed, which a repeat search must not drop. */
const isUsed = (p: Project, paperId: string) =>
  Boolean(
    p.refs.includes(paperId) ||
      p.summaries[paperId] ||
      p.fulltext[paperId] ||
      p.critiques?.[paperId] ||
      p.comparison?.papers.some((c) => c.id === paperId) ||
      p.deep?.paperIds.includes(paperId),
  );

/** A short description of an author, title or DOI search, used as the project's title and idea. */
export function describeLookup(q: LookupQuery): string {
  const names = q.authors.filter(Boolean);
  const by =
    names.length > 2 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.length ? names.join(" and ") : "";
  if (q.doi) return `Paper with DOI ${q.doi}`;
  const parts = [by ? `Papers by ${by}` : `Papers titled “${q.title}”`];
  if (by && q.title) parts.push(`on “${q.title}”`);
  if (q.publisher) parts.push(`published by ${q.publisher}`);
  return parts.join(" ");
}

/** Search by author, co-author, title or DOI: exact matches, so no AI ranking. */
async function runLookup(id: string, q: LookupQuery) {
  const project = getProject(id)!;
  const names = q.authors.filter(Boolean);
  update(id, {
    status: "running",
    error: undefined,
    steps: {
      plan: { state: "active", detail: names.length ? "Matching names to author profiles" : "Reading your search" },
      search: { state: "pending" },
      rank: { state: "pending" },
    },
  });
  try {
    const found = await post<{
      papers: Paper[];
      authors: AuthorMatch[];
      sources: { id: SourceId; ok: boolean; count: number; error?: string }[];
      total: number;
    }>("/api/lookup", { ...q, filters: project.filters });
    const unknown = found.authors.filter((m) => !m.profiles.length).map((m) => m.query);
    setStep(
      id,
      "plan",
      "done",
      names.length ? `${names.length - unknown.length} of ${names.length} names matched to author profiles` : "Exact search",
    );
    update(id, (p) => {
      const fresh = new Set(found.papers.map((x) => x.id));
      const kept = p.papers.filter((x) => !fresh.has(x.id) && isUsed(p, x.id));
      return {
        papers: [...found.papers, ...kept],
        sources: found.sources,
        total: found.total,
        authorMatches: found.authors,
        queries: [describeLookup(q)],
      };
    });
    if (!found.papers.length) {
      setStep(id, "search", "error", "No papers found");
      setStep(id, "rank", "skipped");
      const why = unknown.length
        ? `No author profile matches ${unknown.join(", ")}. Check the spelling, or try the surname with initials (for example “A. Sharma”).`
        : names.length > 1
          ? "No paper lists all of these authors together. Try fewer names, or pick a different profile above."
          : "Nothing matched. Try fewer words, or remove filters.";
      update(id, { status: "error", error: why });
      return;
    }
    const shown = found.papers.length;
    setStep(
      id,
      "search",
      "done",
      found.total > shown ? `${shown} of ${found.total.toLocaleString()} papers shown` : `${shown} papers found`,
    );
    setStep(id, "rank", "done", "Every result matches the search exactly");
    update(id, { status: "ready" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Something went wrong";
    update(id, (p) => {
      const steps = { ...p.steps };
      for (const k of ["plan", "search", "rank"] as const) if (steps[k].state === "active") steps[k] = { state: "error", detail: msg };
      return { steps, status: p.papers.length ? "ready" : "error", error: msg };
    });
  }
}

/** Search again with hand-picked author profiles for one typed name. */
export function pickAuthors(id: string, name: string, profileIds: string[]) {
  const p = getProject(id);
  if (!p?.lookup) return;
  const pick = { ...p.lookup.pick, [name]: profileIds };
  if (!profileIds.length) delete pick[name];
  update(id, { lookup: { ...p.lookup, pick } });
  void runResearch(id);
}

/** Full pipeline: plan queries, search the sources, then rank with AI. */
export async function runResearch(id: string) {
  const project = getProject(id);
  if (!project) return;
  if (project.lookup) return runLookup(id, project.lookup);
  update(id, {
    status: "running",
    error: undefined,
    steps: { plan: { state: "active" }, search: { state: "pending" }, rank: { state: "pending" } },
  });

  try {
    const plan = await post<{ title: string; queries: string[]; keywords: string[]; ai: boolean }>("/api/plan", {
      idea: project.idea,
    });
    update(id, (p) => ({
      title: p.title || plan.title,
      queries: plan.queries,
      keywords: plan.keywords,
    }));
    setStep(id, "plan", "done", plan.ai ? `${plan.queries.length} searches planned` : "Keyword search (AI off)");

    setStep(id, "search", "active");
    const found = await post<{
      papers: Paper[];
      sources: { id: SourceId; ok: boolean; count: number; error?: string }[];
      total: number;
    }>("/api/search", { idea: project.idea, queries: plan.queries, keywords: plan.keywords, filters: project.filters });
    // A repeat search must not drop papers the user cited or read: keep them after the new results.
    update(id, (p) => {
      const fresh = new Set(found.papers.map((x) => x.id));
      const kept = p.papers.filter((x) => !fresh.has(x.id) && isUsed(p, x.id));
      found.papers = [...found.papers, ...kept];
      return { papers: found.papers, sources: found.sources, total: found.total };
    });
    if (!found.papers.length) {
      setStep(id, "search", "error", "No papers found");
      setStep(id, "rank", "skipped");
      update(id, { status: "error", error: "No papers matched. Try broader wording or remove filters." });
      return;
    }
    setStep(id, "search", "done", `${found.total} papers from ${found.sources.filter((s) => s.ok).length} sources`);

    setStep(id, "rank", "active");
    try {
      const top = found.papers.slice(0, 24);
      const { ranks } = await post<{ ranks: { id: string; score: number; why: string; aspects: string[] }[] }>(
        "/api/rank",
        { idea: project.idea, papers: top.map((p) => ({ id: p.id, title: p.title, year: p.year, abstract: p.abstract })) },
      );
      const byId = new Map(ranks.map((r) => [r.id, r]));
      const papers = found.papers
        .map((p) => {
          const r = byId.get(p.id);
          return r
            ? { ...p, relevance: { score: r.score, level: level(r.score), why: r.why, aspects: r.aspects, method: "ai" as const } }
            : p;
        })
        .sort((a, b) => {
          // AI-ranked papers first, by rubric score; the rest keep keyword order.
          const am = a.relevance?.method === "ai" ? 1 : 0;
          const bm = b.relevance?.method === "ai" ? 1 : 0;
          if (am !== bm) return bm - am;
          return (b.relevance?.score ?? 0) - (a.relevance?.score ?? 0) || (b.lexical ?? 0) - (a.lexical ?? 0);
        });
      update(id, { papers });
      setStep(id, "rank", "done", `${ranks.length} papers scored and explained`);
    } catch (e) {
      setStep(id, "rank", "skipped", e instanceof Error ? e.message : "AI ranking unavailable");
    }
    update(id, { status: "ready" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Something went wrong";
    update(id, (p) => {
      const steps = { ...p.steps };
      for (const k of ["plan", "search", "rank"] as const) if (steps[k].state === "active") steps[k] = { state: "error", detail: msg };
      return { steps, status: p.papers.length ? "ready" : "error", error: msg };
    });
  }
}

/** Open access known, or a DOI/arXiv id that may lead to an open copy. */
export const canFetchFullText = (p: Paper) => Boolean(p.pdfUrl || p.pmcid || p.arxivId || (p.isOpenAccess && p.doi));

export async function loadFullText(projectId: string, paper: Paper): Promise<FullText | null> {
  const existing = getProject(projectId)?.fulltext[paper.id];
  if (existing) return existing;
  if (!canFetchFullText(paper)) return null;
  const res = await post<{ passages: Passage[]; pages?: number; via: string; sourceUrl: string }>("/api/fulltext", {
    pdfUrl: paper.pdfUrl,
    pmcid: paper.pmcid,
    doi: paper.doi,
    arxivId: paper.arxivId,
    title: paper.title.slice(0, 1000),
    authors: paper.authors.slice(0, 100),
  });
  const ft: FullText = { passages: res.passages, pages: res.pages, origin: "open-access", via: res.via, sourceUrl: res.sourceUrl };
  update(projectId, (p) => ({ fulltext: { ...p.fulltext, [paper.id]: ft } }));
  return ft;
}

export function saveUploadedFullText(projectId: string, paperId: string, passages: Passage[], pages: number) {
  update(projectId, (p) => ({ fulltext: { ...p.fulltext, [paperId]: { passages, pages, origin: "upload" } } }));
}

/** A published paper with an arXiv link: some indexes attach the wrong preprint, and its abstract, to a DOI. */
export const needsLinkCheck = (paper: Paper) =>
  Boolean(paper.doi && !/^10\.48550\//.test(paper.doi) && (paper.arxivId || /arxiv\.org/i.test(paper.pdfUrl ?? "")));

/** The paper as stored after its arXiv link was confirmed, so AI never reads another paper's text. */
export async function confirmedPaper(projectId: string, paper: Paper): Promise<Paper> {
  if (needsLinkCheck(paper) && !getProject(projectId)?.access?.[paper.id]) await findAccess(projectId, paper).catch(() => {});
  return getProject(projectId)?.papers.find((p) => p.id === paper.id) ?? paper;
}

const paperInput = (paper: Paper) => ({
  id: paper.id,
  title: paper.title.slice(0, 1000),
  authors: paper.authors.slice(0, 100),
  year: paper.year,
  abstract: paper.abstract?.slice(0, 12_000),
  doi: paper.doi,
  venue: paper.venue?.slice(0, 500),
});

/** Limitations and weaknesses, each resting on a checked quote or a full-text search. */
export async function critiquePaper(projectId: string, found: Paper): Promise<Critique> {
  const paper = await confirmedPaper(projectId, found);
  // Without a readable full text the abstract is used, and the result says so.
  const ft = await loadFullText(projectId, paper).catch(() => null);
  const { critique } = await post<{ critique: Critique }>("/api/critique", { paper: paperInput(paper), passages: ft?.passages });
  update(projectId, (p) => ({ critiques: { ...p.critiques, [paper.id]: critique } }));
  return critique;
}

export async function comparePapers(projectId: string, paperIds: string[], onPhase?: (text: string) => void): Promise<void> {
  const find = () => paperIds.map((id) => getProject(projectId)?.papers.find((p) => p.id === id)).filter((p): p is Paper => Boolean(p));
  await Promise.all(find().map((p) => confirmedPaper(projectId, p)));
  await prefetchFullTexts(projectId, find(), (done, total) => onPhase?.(`Loading open full texts (${done}/${total})…`));
  onPhase?.("Comparing the papers and checking quotes…");
  const project = getProject(projectId);
  // The server reads about 11,500 characters in total, shared between the papers.
  const budget = Math.floor(11_000 / paperIds.length);
  const papers = find().flatMap((p) => {
    const ft = project?.fulltext[p.id];
    const text = ft ? selectPassages(ft.passages, budget).map((x) => x.text).join("\n") : p.abstract;
    return text ? [{ id: p.id, title: p.title.slice(0, 1000), year: p.year, basis: ft ? "fulltext" : "abstract", text: text.slice(0, 12_000) }] : [];
  });
  if (papers.length < 2) throw new Error("Pick at least two papers that have an abstract or full text.");
  const { comparison } = await post<{ comparison: Comparison }>("/api/compare", { papers });
  update(projectId, { comparison });
}

/** Look for legal open copies of a paper and remember the result. */
export async function findAccess(projectId: string, paper: Paper): Promise<void> {
  const report = await post<AccessReport>("/api/access", {
    abstract: paper.abstract?.slice(0, 1000),
    arxivId: paper.arxivId ?? /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i.exec(paper.pdfUrl ?? "")?.[1],
    doi: paper.doi,
    title: paper.title.slice(0, 1000),
    authors: paper.authors.slice(0, 100),
  });
  const pdf = report.copies.find((c) => c.pdfUrl)?.pdfUrl;
  update(projectId, (p) => ({
    access: { ...p.access, [paper.id]: report },
    // A copy that was found can now also be read for summaries.
    papers: p.papers.map((x) => {
      if (x.id !== paper.id) return x;
      // Links to an arXiv paper that turned out to be a different one are removed.
      const wrong = (s?: string) => Boolean(s && report.rejected?.some((id) => s.includes(id)));
      const kept = { ...x, pdfUrl: wrong(x.pdfUrl) ? undefined : x.pdfUrl, arxivId: wrong(x.arxivId) ? undefined : x.arxivId, abstract: report.wrongAbstract ? undefined : x.abstract };
      if (!report.copies.length) return report.rejected?.length ? { ...kept, isOpenAccess: false } : x;
      return { ...kept, isOpenAccess: true, pdfUrl: kept.pdfUrl ?? pdf, arxivId: kept.arxivId ?? report.arxivId };
    }),
  }));
}

export async function explainPaper(projectId: string, found: Paper, useFullText: boolean): Promise<Summary> {
  const paper = await confirmedPaper(projectId, found);
  let passages: Passage[] | undefined;
  if (useFullText) {
    try {
      const ft = getProject(projectId)?.fulltext[paper.id] ?? (await loadFullText(projectId, paper));
      passages = ft?.passages;
    } catch (e) {
      // No readable open copy: explain from the abstract instead of failing, and say so.
      if (!paper.abstract) throw e;
      toast.info("No open full text could be read, so this summary uses the abstract. Upload the PDF for a full reading.");
    }
  }
  const { summary } = await post<{ summary: Summary }>("/api/explain", { paper: paperInput(paper), passages });
  update(projectId, (p) => ({ summaries: { ...p.summaries, [paper.id]: summary } }));
  return summary;
}

/** Text for gap analysis: stated limitations and conclusions when the full text is loaded, else the abstract. */
function gapText(project: Project, paper: Paper): { text: string; basis: "fulltext" | "abstract" } | null {
  const ft = project.fulltext[paper.id];
  if (ft) {
    const parts = ft.passages.filter((p) => /limitation|threat|future|conclu|discussion|abstract/i.test(p.section));
    const text = (parts.length ? parts : ft.passages.slice(0, 4)).map((p) => p.text).join("\n").slice(0, 6000);
    if (text) return { text, basis: "fulltext" };
  }
  return paper.abstract ? { text: paper.abstract.slice(0, 8000), basis: "abstract" } : null;
}

/** Fetch open full texts for the given papers, a few at a time. Failures are skipped. */
export async function prefetchFullTexts(projectId: string, papers: Paper[], onProgress?: (done: number, total: number) => void) {
  const todo = papers.filter((p) => !getProject(projectId)?.fulltext[p.id] && canFetchFullText(p));
  if (!todo.length) return;
  let next = 0;
  let done = 0;
  onProgress?.(0, todo.length);
  await Promise.all(
    Array.from({ length: Math.min(3, todo.length) }, async () => {
      while (next < todo.length) {
        const p = todo[next++];
        await loadFullText(projectId, p).catch(() => null);
        onProgress?.(++done, todo.length);
      }
    }),
  );
}

export async function findGaps(
  projectId: string,
  paperIds: string[],
  onPhase?: (text: string) => void,
): Promise<{ gaps: Gaps; dropped: number }> {
  const start = getProject(projectId);
  if (!start) throw new Error("Project not found");
  // Authors state limitations in the paper body far more often than in abstracts.
  const chosen = paperIds.map((pid) => start.papers.find((p) => p.id === pid)).filter((p): p is Paper => Boolean(p));
  await prefetchFullTexts(projectId, chosen, (done, total) => onPhase?.(`Loading open full texts (${done}/${total})…`));
  onPhase?.("Reading the papers and checking quotes…");
  const project = getProject(projectId)!;
  const papers = paperIds
    .map((pid) => project.papers.find((p) => p.id === pid))
    .filter((p): p is Paper => Boolean(p))
    .map((p) => ({ p, t: gapText(project, p) }))
    .filter((x): x is { p: Paper; t: { text: string; basis: "fulltext" | "abstract" } } => x.t !== null)
    .map(({ p, t }) => ({ id: p.id, title: p.title, year: p.year, ...t }));
  if (papers.length < 2) throw new Error("Pick at least two papers that have an abstract or full text.");
  const res = await post<{ gaps: Gaps; droppedUnverified: number }>("/api/gaps", { idea: project.idea, papers });
  update(projectId, { gaps: res.gaps });
  return { gaps: res.gaps, dropped: res.droppedUnverified };
}

export function toggleRef(projectId: string, paperId: string) {
  update(projectId, (p) => {
    const on = p.refs.includes(paperId);
    if (!on) toast.success("Added to references");
    return { refs: on ? p.refs.filter((r) => r !== paperId) : [...p.refs, paperId] };
  });
}
