import { normalize } from "./text";

// Conference and journal facts. Pure functions: anything that cannot be read with
// certainty comes back empty, so the interface can say "unconfirmed" instead of guessing.

export const AREAS = {
  AI: "Artificial intelligence",
  CG: "Graphics and multimedia",
  CT: "Theory of computing",
  DB: "Databases, data mining and retrieval",
  DS: "Systems, architecture and storage",
  HI: "Human-computer interaction",
  MX: "Interdisciplinary and emerging",
  NW: "Networks",
  SC: "Security and privacy",
  SE: "Software engineering and languages",
} as const;

export type AreaId = keyof typeof AREAS;

export interface Deadline {
  kind: "Abstract" | "Paper";
  /** As listed, e.g. "2027-01-15 23:59". */
  text: string;
  timezone: string;
  /** Epoch milliseconds, for sorting and countdowns. */
  at: number;
  note?: string;
}

export interface Rank {
  value: string;
  /** Edition the rank comes from, e.g. "ICORE2026". */
  source: string;
  url: string;
}

export interface ConferenceEvent {
  id: string;
  acronym: string;
  name: string;
  area?: AreaId;
  year: number;
  website: string;
  /** Dates as listed by the source. */
  dateText?: string;
  start?: string;
  end?: string;
  place?: string;
  format?: "online" | "hybrid";
  deadlines: Deadline[];
  rank?: Rank;
  source: { name: string; url: string };
}

export interface JournalInfo {
  id: string;
  name: string;
  publisher?: string;
  issn?: string;
  website?: string;
  /** Papers on the topic in the last years, from OpenAlex. */
  papersOnTopic: number;
  doaj: boolean;
  scopus: { indexed: boolean; quartile?: "Q1" | "Q2" | "Q3" | "Q4"; percentile?: number; subject?: string; citeScore?: string; year?: string; url?: string } | null;
}

export interface SiteCheck {
  /** Pages of the event's website that were read. */
  pages: string[];
  error?: string;
  items: { field: "Start date" | "Location" | "Paper deadline" | "Format"; expected?: string; quote?: string; page?: string }[];
  checkedAt: number;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthNumber(name: string): number | undefined {
  const n = name.toLowerCase().replace(".", "");
  const i = n.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(n) || (n === "sept" && m === "september")) : -1;
  return i < 0 ? undefined : i + 1;
}

function iso(y: number, m: number, d: number): string | undefined {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return t.toISOString().slice(0, 10);
}

/** Reads "May 4-8, 2027", "April 27 - May 1, 2027" and single days. Anything else returns null. */
export function parseEventDates(text: string): { start: string; end: string } | null {
  const m = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:\s*[-–—]\s*(?:([A-Za-z]+)\.?\s+)?(\d{1,2}))?,?\s+(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const year = Number(m[5]);
  const from = monthNumber(m[1]);
  const to = m[3] ? monthNumber(m[3]) : from;
  if (!from || !to) return null;
  // "December 30 - January 3, 2027" starts in the year before.
  const start = iso(to < from ? year - 1 : year, from, Number(m[2]));
  const end = m[4] ? iso(year, to, Number(m[4])) : start;
  return start && end && start <= end ? { start, end } : null;
}

/** "2027-01-15 23:59:59" in a listed timezone, as epoch milliseconds. */
export function parseDeadline(text: string, timezone: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text.trim());
  if (!m || !iso(Number(m[1]), Number(m[2]), Number(m[3]))) return null;
  const tz = timezone.trim().toUpperCase();
  let offset: number;
  const u = /^UTC\s*([+-]\d{1,2})?(?::?(\d{2}))?$/.exec(tz);
  if (tz === "AOE") offset = -12;
  else if (tz === "PT" || tz === "PST") offset = -8;
  else if (tz === "PDT") offset = -7;
  else if (u) offset = u[1] ? Number(u[1]) + (Math.sign(Number(u[1])) * Number(u[2] ?? 0)) / 60 : 0;
  else return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 23), +(m[5] ?? 59), +(m[6] ?? 0)) - offset * 3_600_000;
}

/** Only what the listing itself says. A city alone does not prove an event is in person only. */
export function listedFormat(place: string, dates = ""): ConferenceEvent["format"] {
  const online = /\b(online|virtual)\b/i;
  if (/\bhybrid\b/i.test(place)) return "hybrid";
  if (/^\s*(fully )?(online|virtual)( (conference|event))?\s*$/i.test(place)) return "online";
  if (online.test(place) || (/in-person/i.test(dates) && online.test(dates))) return "hybrid";
  return undefined;
}

/** RFC 4180 rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.length > 1) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

export interface CoreRow {
  id: string;
  title: string;
  acronym: string;
  source: string;
  rank: string;
}

/** Conferences the ranking lists under another acronym, checked by hand against ICORE2026. */
const CORE_ACRONYMS: Record<string, string> = {
  SIGKDD: "KDD",
  "ACM MM": "ACMMM",
  "USENIX Security": "USENIX-Security",
  CSFW: "CSF",
  "UbiComp/ISWC": "UbiComp",
};

const GENERIC = new Set(
  "acm ieee ifip usenix aaai siam international annual conference conferences symposium symposia workshop workshops meeting joint on of the and in for with to a an its world european asian pacific asia".split(" "),
);
const titleWords = (s: string) => new Set(normalize(s).replace(/-/g, " ").split(" ").filter((w) => w && !GENERIC.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w)));
const acronymKey = (s: string) => normalize(s).replace(/^(acm|ieee|ieee acm|usenix)\s+/, "").replace(/[^a-z0-9]/g, "");

/**
 * The official ranking row for a conference. Acronyms are reused by unrelated events, so an
 * acronym match also needs the names to agree, or a second source (`listedRank`, curated by
 * the conference list) to give the same rank. Otherwise no rank is given.
 */
export function matchCore(name: string, acronym: string, rows: CoreRow[], listedRank?: string): CoreRow | undefined {
  const want = titleWords(name);
  const key = acronymKey(CORE_ACRONYMS[acronym] ?? acronym);
  const same = rows.filter((r) => acronymKey(r.acronym) === key);
  if (CORE_ACRONYMS[acronym] && same.length === 1) return same[0];
  const scored = same
    .map((r) => {
      // Former names in brackets are not part of the title.
      const have = titleWords(r.title.replace(/\(.*$/, "") || r.title);
      return { r, overlap: [...want].filter((w) => have.has(w)).length / Math.max(want.size, have.size, 1) };
    })
    .sort((a, b) => b.overlap - a.overlap);
  if (scored[0]?.overlap > 0.5 && scored[0].overlap !== scored[1]?.overlap) return scored[0].r;
  return same.length === 1 && /^(A\*|A|B|C)$/.test(same[0].rank) && same[0].rank === listedRank ? same[0] : undefined;
}

/** Scopus quartile bands on the CiteScore percentile. */
export function quartile(percentile: number): "Q1" | "Q2" | "Q3" | "Q4" {
  return percentile >= 75 ? "Q1" : percentile >= 50 ? "Q2" : percentile >= 25 ? "Q3" : "Q4";
}

/** All the ways a page may write a date, matched on word boundaries. */
function datePattern(isoDate: string): RegExp {
  const [y, m, d] = isoDate.split("-").map(Number);
  const full = MONTHS[m - 1];
  const name = `(?:${full}|${full.slice(0, 3)}${m === 9 ? "|sept" : ""})\\.?`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  return new RegExp(`\\b${name}\\s+${day}(?!\\d)|(?<!\\d)${day}(?:\\s*[-–—]\\s*\\d{1,2}(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?${name}(?![a-z])|\\b${y}-${mm}-${dd}\\b`, "gi");
}

function snippet(text: string, at: number, len: number): string {
  const from = Math.max(0, at - 70);
  const to = Math.min(text.length, at + len + 70);
  return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
}

/** A date counts only when no different year stands right next to it. */
export function findDate(text: string, isoDate: string): string | undefined {
  const year = isoDate.slice(0, 4);
  for (const m of text.matchAll(datePattern(isoDate))) {
    const near = text.slice(m.index, m.index + m[0].length + 24);
    const nearest = /\b20\d{2}\b/.exec(near)?.[0];
    if (nearest ? nearest === year : text.includes(year)) return snippet(text, m.index, m[0].length);
  }
  return undefined;
}

export function findPhrase(text: string, re: RegExp): string | undefined {
  const m = re.exec(text);
  return m ? snippet(text, m.index, m[0].length) : undefined;
}

/** Place names worth looking for: the listed parts without countries, states or "online". */
export function placeNames(place: string): string[] {
  return place
    .split(/;|\band\b|&/)
    .map((p) => p.split(",").map((x) => x.trim()).filter(Boolean))
    .flatMap((parts) => (parts.length > 2 ? parts.slice(0, -1) : parts.slice(0, 1)))
    .filter((x) => x.length > 2 && !/online|virtual|hybrid|tbd|tba/i.test(x));
}

const AREA_HINTS: [AreaId, RegExp][] = [
  ["AI", /\b(learning|neural|language models?|llms?|vision|nlp|artificial intelligence|classification|deep|robot\w*|reinforcement|transformers?)\b/i],
  ["SC", /\b(security|privacy|attack\w*|malware|phishing|encrypt\w*|crypto\w*|threats?|intrusion|vulnerabilit\w*|federated)\b/i],
  ["DB", /\b(databases?|data mining|retrieval|recommend\w*|knowledge graphs?|quer(y|ies)|big data)\b/i],
  ["NW", /\b(networks? protocol|wireless|5g|6g|iot|internet of things|routing|sensor networks?|telecom\w*)\b/i],
  ["SE", /\b(software|programming|code|debugging|compilers?|testing tools?)\b/i],
  ["HI", /\b(user (study|experience|interface)|usability|accessibility|human-computer|interaction design|wearables?)\b/i],
  ["CG", /\b(graphics|rendering|3d|multimedia|video|audio|animation|image processing)\b/i],
  ["DS", /\b(gpu|hardware|distributed systems?|cloud|storage|processors?|fpga|edge computing)\b/i],
  ["CT", /\b(complexity|algorithms?|theorem|formal verification|automata|combinatorial)\b/i],
  ["MX", /\b(bioinformatics|medical|health\w*|clinical|genom\w*|education\w*)\b/i],
];

/** Fields to show first for a project. It only sets the filter; the user can change it. */
export function guessAreas(text: string): AreaId[] {
  return AREA_HINTS.filter(([, re]) => re.test(text)).map(([id]) => id);
}
