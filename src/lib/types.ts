// Shared types used by the API routes and the client.

export type SourceId =
  | "openalex"
  | "semanticscholar"
  | "crossref"
  | "europepmc"
  | "arxiv"
  | "doaj"
  | "hal"
  | "eric"
  | "inspire"
  | "jstage"
  | "core"
  | "springer"
  | "ieee";

export const SOURCE_NAMES: Record<SourceId, string> = {
  openalex: "OpenAlex",
  semanticscholar: "Semantic Scholar",
  crossref: "Crossref",
  europepmc: "Europe PMC / PubMed",
  arxiv: "arXiv",
  doaj: "DOAJ",
  hal: "HAL",
  eric: "ERIC",
  inspire: "INSPIRE-HEP",
  jstage: "J-STAGE",
  core: "CORE",
  springer: "Springer Nature API",
  ieee: "IEEE Xplore API",
};

export interface Relevance {
  /** 0-100. With method "ai" it is a rubric score; with "keyword" it is scaled BM25; with "match" it is how exactly the paper matches an author, title or DOI lookup. */
  score: number;
  level: "high" | "medium" | "low";
  why: string;
  aspects: string[];
  method: "ai" | "keyword" | "match";
}

/** A search by author, co-author, title or DOI instead of a research idea. */
export interface LookupQuery {
  /** Author names; with two or more, only papers they wrote together. */
  authors: string[];
  /** Title words, or topic words to narrow an author's papers. */
  title?: string;
  doi?: string;
  /** Publisher label to keep, e.g. "IEEE" or "Springer". */
  publisher?: string;
  sort: "cited" | "newest" | "relevance";
  /** Author profiles chosen by hand, per author name as typed. */
  pick?: Record<string, string[]>;
}

/** One author profile in OpenAlex that matches a typed name. */
export interface AuthorProfile {
  id: string;
  name: string;
  institution?: string;
  works: number;
  chosen: boolean;
}

export interface AuthorMatch {
  query: string;
  profiles: AuthorProfile[];
}

export interface Paper {
  /** Stable key: lower-case DOI when present, otherwise a source-specific id. */
  id: string;
  title: string;
  authors: string[];
  year?: number;
  abstract?: string;
  doi?: string;
  /** Publisher or landing page. */
  url?: string;
  /** Open-access PDF, when one is known. */
  pdfUrl?: string;
  /** PubMed Central id: open full text as structured XML from Europe PMC. */
  pmcid?: string;
  arxivId?: string;
  /** Preprints and other work not (yet) peer reviewed. */
  isPreprint?: boolean;
  venue?: string;
  publisher?: string;
  venueType?: string;
  issn?: string[];
  isOpenAccess: boolean;
  citedBy?: number;
  /** Which search APIs returned this paper. */
  foundVia: SourceId[];
  /** Short publisher label shown as a badge, e.g. "Springer", "IEEE", "arXiv". */
  label: string;
  indexing: {
    /** From OpenAlex source metadata. */
    doaj?: boolean;
    /** true/false when checked with the Elsevier Serial Title API; null when not checked. */
    scopus: boolean | null;
  };
  lexical?: number;
  relevance?: Relevance;
}

export interface Passage {
  id: string;
  section: string;
  page?: number;
  text: string;
}

export interface Claim {
  text: string;
  /** Passage ids the claim is based on. */
  refs: string[];
  /** Set by the server when the claim could not be fully checked against its passages. */
  warning?: string;
}

/** Something the AI concludes that the authors do not say themselves. */
export interface Inference extends Claim {
  reasoning: string;
}

export interface Summary {
  basis: "fulltext" | "abstract";
  researchQuestion: Claim;
  methods: Claim[];
  findings: Claim[];
  limitations: Claim[];
  /** Missing on summaries saved before these were added. */
  contributions?: Claim[];
  conclusions?: Claim[];
  inferred?: Inference[];
  createdAt: number;
}

export const CRITIQUE_ASPECTS = [
  { id: "sample", name: "Sample size" },
  { id: "bias", name: "Data and bias" },
  { id: "assumptions", name: "Assumptions" },
  { id: "generalisability", name: "Generalisability" },
  { id: "reproducibility", name: "Reproducibility" },
  { id: "unaddressed", name: "Unanswered questions" },
] as const;

export type CritiqueAspect = (typeof CRITIQUE_ASPECTS)[number]["id"];

export interface CritiquePoint {
  aspect: CritiqueAspect;
  observation: string;
  /** Why this weakens the paper. AI reasoning, shown as such. */
  reasoning: string;
  /** "quoted": rests on an exact quote. "absent": the full text was searched for these terms and has none. */
  evidence: { kind: "quoted"; quote: string; passageId: string; page?: number; section: string } | { kind: "absent"; terms: string[] };
}

export interface Critique {
  basis: "fulltext" | "abstract";
  points: CritiquePoint[];
  /** Points removed because their evidence did not check out. */
  dropped: number;
  createdAt: number;
}

export const COMPARE_DIMENSIONS = [
  { id: "objective", name: "Objective" },
  { id: "method", name: "Methodology" },
  { id: "data", name: "Data" },
  { id: "results", name: "Results" },
  { id: "limitations", name: "Limitations" },
] as const;

export type CompareDimension = (typeof COMPARE_DIMENSIONS)[number]["id"];

/** A fact about one paper with the exact words it rests on; null when nothing checkable was found. */
export type ComparedFact = { text: string; quote: string; verbatim?: boolean } | null;

export interface Comparison {
  papers: { id: string; basis: "fulltext" | "abstract"; facts: Record<CompareDimension, ComparedFact> }[];
  relations: {
    kind: "agreement" | "contradiction" | "complementary";
    point: string;
    evidence: { paperId: string; quote: string }[];
  }[];
  /** Research gaps, worded as questions because only part of each paper was read. */
  questions: { question: string; reasoning: string; evidence: { paperId: string; quote: string }[] }[];
  dropped: number;
  createdAt: number;
}

/** A legal open copy of a paper. */
export interface OpenCopy {
  url: string;
  pdfUrl?: string;
  host: string;
  version: "published" | "accepted" | "preprint" | "unknown";
  /** The index that reports this copy. */
  source: string;
}

export interface AccessReport {
  /** "closed" only when OpenAlex records the DOI as closed and no other source has a copy. */
  status: "open" | "closed" | "unknown";
  copies: OpenCopy[];
  arxivId?: string;
  checked: string[];
  /** arXiv ids an index linked to this paper but which are a different paper. */
  rejected?: string[];
  /** The abstract an index gave this paper belongs to one of those other papers. */
  wrongAbstract?: boolean;
}

export interface StatedLimitation {
  paperId: string;
  limitation: string;
  /** Exact text from the paper, checked on the server. */
  quote: string;
  basis: "fulltext" | "abstract";
}

export interface SuggestedQuestion {
  question: string;
  rationale: string;
  buildsOn: string[];
}

export interface Gaps {
  stated: StatedLimitation[];
  suggested: SuggestedQuestion[];
  createdAt: number;
}

export interface SearchFilters {
  yearFrom?: number;
  yearTo?: number;
  openAccessOnly?: boolean;
}

export interface SourceInfo {
  id: SourceId;
  name: string;
  /** What the source covers, shown to the user. */
  coverage: string;
  on: boolean;
  /** Environment variable that turns it on or raises its limits. */
  key?: string;
  keyRequired?: boolean;
}

export interface SourceStatus {
  ai: boolean;
  scopus: boolean;
  unpaywall: boolean;
  sources: SourceInfo[];
}

export const CITATION_STYLES = [
  { id: "apa", name: "APA 7th" },
  { id: "ieee", name: "IEEE" },
  { id: "modern-language-association", name: "MLA 9th" },
  { id: "chicago-author-date", name: "Chicago (author-date)" },
  { id: "harvard-cite-them-right", name: "Harvard" },
  { id: "vancouver", name: "Vancouver" },
] as const;

export type CitationStyle = (typeof CITATION_STYLES)[number]["id"];
