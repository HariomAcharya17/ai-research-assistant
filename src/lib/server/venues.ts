import "server-only";
import { parse } from "yaml";
import { decodeEntities } from "@/lib/text";
import {
  AREAS, findDate, findPhrase, listedFormat, matchCore, parseCsv, parseDeadline, parseEventDates, placeNames, quartile,
  type AreaId, type ConferenceEvent, type CoreRow, type Deadline, type JournalInfo, type SiteCheck,
} from "@/lib/venues";
import { isPublicHttpUrl } from "./fulltext";
import { getJSON, getText, str, xml } from "./sources";

const CCF_URL = "https://ccfddl.github.io/conference/allconf.yml";
const CCF_SITE = "https://github.com/ccfddl/ccf-deadlines";
const CORE_EDITION = "ICORE2026";
const CORE_URL = `https://portal.core.edu.au/conf-ranks/?search=&by=all&source=${CORE_EDITION}&sort=atitle&page=1&do=Export`;
const HOUR = 3_600_000;

/** Keep a slow, shared result in memory; on failure an older copy is better than none. */
function cached<T>(ttl: number, load: () => Promise<T>) {
  let hit: { at: number; value: T } | undefined;
  let pending: Promise<T> | undefined;
  return async (): Promise<{ value: T; at: number }> => {
    if (hit && Date.now() - hit.at < ttl) return hit;
    pending ??= load().finally(() => (pending = undefined));
    try {
      hit = { at: Date.now(), value: await pending };
    } catch (e) {
      if (!hit) throw e;
    }
    return hit;
  };
}

/* ---------------- Conferences ---------------- */

interface CcfConf {
  title: string;
  description: string;
  sub: string;
  rank?: { core?: string };
  confs?: {
    year: number;
    id: string;
    link: string;
    timeline?: { abstract_deadline?: unknown; deadline?: unknown; comment?: unknown }[];
    timezone?: string;
    date?: unknown;
    place?: unknown;
  }[];
}

export function toCoreRows(csv: string): CoreRow[] {
  return parseCsv(csv).map((r) => ({ id: r[0].trim(), title: r[1].trim(), acronym: r[2].trim(), source: r[3].trim(), rank: r[4].trim() }));
}

/** Events that have not ended. Exported for tests. */
export function toEvents(conferences: CcfConf[], core: CoreRow[], now = Date.now()): ConferenceEvent[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const thisYear = Number(today.slice(0, 4));
  return conferences.flatMap((c) => {
    const upcoming = (c.confs ?? []).flatMap((e): ConferenceEvent[] => {
      const dateText = e.date ? String(e.date).trim() : undefined;
      const dates = dateText ? parseEventDates(dateText) : null;
      if (dates ? dates.end < today : e.year < thisYear) return [];
      const timezone = e.timezone ?? "";
      const deadlines = (e.timeline ?? []).flatMap((t) =>
        (["Abstract", "Paper"] as const).flatMap((kind): Deadline[] => {
          const raw = kind === "Abstract" ? t.abstract_deadline : t.deadline;
          const at = raw ? parseDeadline(String(raw), timezone) : null;
          return at === null ? [] : [{ kind, text: String(raw).slice(0, 16), timezone, at, note: t.comment ? String(t.comment) : undefined }];
        }),
      );
      const place = e.place && !/^tb[da]$/i.test(String(e.place).trim()) ? String(e.place).trim() : undefined;
      return [
        {
          id: e.id,
          acronym: c.title,
          name: c.description,
          area: c.sub in AREAS ? (c.sub as AreaId) : undefined,
          year: e.year,
          website: isPublicHttpUrl(e.link) ? e.link : CCF_SITE,
          dateText,
          ...(dates ?? {}),
          place,
          format: place ? listedFormat(place, dateText) : undefined,
          deadlines,
          source: { name: "ccf-deadlines", url: CCF_SITE },
        },
      ];
    });
    if (!upcoming.length) return [];
    const row = matchCore(c.description, c.title, core, c.rank?.core);
    if (!row) return upcoming;
    const rank = { value: row.rank, source: row.source, url: `https://portal.core.edu.au/conf-ranks/${encodeURIComponent(row.id)}/` };
    return upcoming.map((e) => ({ ...e, rank }));
  });
}

const conferenceList = cached(6 * HOUR, async () => parse(await getText(CCF_URL)) as CcfConf[]);
const coreList = cached(24 * HOUR, async () => {
  const rows = toCoreRows(await getText(CORE_URL));
  if (rows.length < 500) throw new Error("The CORE export looks incomplete");
  return rows;
});

export async function conferences() {
  const [list, core] = await Promise.all([conferenceList(), coreList().catch(() => null)]);
  return { events: toEvents(list.value, core?.value ?? []), updatedAt: list.at, rankSource: core ? CORE_EDITION : null };
}

/* ---------------- Community listings (WikiCFP) ---------------- */

let lastWiki = 0;
const wikiCache = new Map<string, { at: number; events: ConferenceEvent[] }>();

export function parseWikiCfp(feed: string, now = Date.now()): ConferenceEvent[] {
  const items = (xml.parse(feed) as { rss?: { channel?: { item?: unknown } } }).rss?.channel?.item;
  const today = new Date(now).toISOString().slice(0, 10);
  return (Array.isArray(items) ? items : items ? [items] : []).flatMap((raw): ConferenceEvent[] => {
    const it = raw as Record<string, unknown>;
    const title = decodeEntities(str(it.title) ?? "");
    const link = decodeEntities(str(Array.isArray(it.link) ? it.link[0] : it.link) ?? "").replace(/^http:/, "https:");
    const eventId = /eventid=(\d+)/.exec(link)?.[1];
    const m = /\[([^\]]*)\]\s*\[([^\]]*)\]\s*$/.exec(decodeEntities(str(it.description) ?? ""));
    if (!eventId || !m) return [];
    const [a, b] = m[2].split(/\s+-\s+/);
    const start = parseEventDates(a ?? "")?.start;
    const end = parseEventDates(b ?? a ?? "")?.end;
    if (!start || !end || end < today) return [];
    const [head, ...rest] = title.split(" : ");
    const place = m[1].trim();
    return [
      {
        id: `wikicfp-${eventId}`,
        acronym: head.replace(/\s+/g, " ").trim(),
        name: rest.join(" : ").trim() || head.trim(),
        year: Number(start.slice(0, 4)),
        website: link,
        dateText: m[2],
        start,
        end,
        place: place && !/^n\/?a$/i.test(place) ? place : undefined,
        format: listedFormat(place),
        deadlines: [],
        source: { name: "WikiCFP", url: link },
      },
    ];
  });
}

export async function communityEvents(topic: string): Promise<ConferenceEvent[]> {
  const key = topic.toLowerCase().trim();
  const hit = wikiCache.get(key);
  if (hit && Date.now() - hit.at < 12 * HOUR) return hit.events;
  // WikiCFP asks for at most one request every five seconds.
  const wait = lastWiki + 5000 - Date.now();
  lastWiki = Math.max(Date.now(), lastWiki + 5000);
  if (wait > 15_000) throw new Error("WikiCFP is busy right now. Try again in a minute.");
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const events = parseWikiCfp(await getText(`http://www.wikicfp.com/cfp/rss?cat=${encodeURIComponent(key)}`));
  if (wikiCache.size > 200) wikiCache.clear();
  wikiCache.set(key, { at: Date.now(), events });
  return events;
}

/* ---------------- Check against the event's own website ---------------- */

const MAX_HTML = 1_500_000;

async function readPage(start: string): Promise<{ url: string; html: string }> {
  let url = start;
  for (let hop = 0; hop < 6; hop++) {
    if (!isPublicHttpUrl(url)) throw new Error("Unsupported link");
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ai-research-assistant/0.2)", Accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      url = new URL(loc, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`The website answered with error ${res.status}`);
    if (!/html/i.test(res.headers.get("content-type") ?? "")) throw new Error("The website did not return a page");
    return { url, html: (await res.text()).slice(0, MAX_HTML) };
  }
  throw new Error("The website redirects too many times");
}

export function pageText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      // Superscript endings such as 3<sup>rd</sup> belong to the number.
      .replace(/<\/?(sup|span|b|strong|em|i)\b[^>]*>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&(ndash|mdash|#8211|#8212);/gi, "-")
      .replace(/&[lr]dquo;/gi, '"')
      .replace(/&[lr]squo;/gi, "'"),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** Same-site pages likely to hold dates and calls for papers. */
export function datePages(html: string, base: string): string[] {
  const host = new URL(base).hostname;
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)[^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, " ");
    if (!/important dates|\bdates\b|call for|cfp|deadline|submission/i.test(`${label} ${m[1]}`)) continue;
    try {
      const u = new URL(decodeEntities(m[1]), base);
      u.hash = "";
      if (u.hostname === host && /^https?:$/.test(u.protocol) && !/\.(pdf|docx?|zip)$/i.test(u.pathname) && u.toString() !== base) out.add(u.toString());
    } catch {
      /* not a link */
    }
  }
  return [...out].slice(0, 3);
}

export function checkPages(event: ConferenceEvent, pages: { url: string; text: string }[]): SiteCheck["items"] {
  const look = (find: (text: string) => string | undefined) => {
    for (const p of pages) {
      const quote = find(p.text);
      if (quote) return { quote, page: p.url };
    }
    return {};
  };
  const items: SiteCheck["items"] = [];
  if (event.start) items.push({ field: "Start date", expected: event.start, ...look((t) => findDate(t, event.start!)) });
  const names = event.place ? placeNames(event.place) : [];
  if (names.length) {
    const re = new RegExp(`\\b(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
    items.push({ field: "Location", expected: event.place, ...look((t) => findPhrase(t, re)) });
  }
  const paper = event.deadlines.filter((d) => d.kind === "Paper");
  const next = paper.find((d) => d.at > Date.now()) ?? paper.at(-1);
  if (next) items.push({ field: "Paper deadline", expected: next.text.slice(0, 10), ...look((t) => findDate(t, next.text.slice(0, 10))) });
  items.push({
    field: "Format",
    expected: event.format,
    ...look((t) => findPhrase(t, /\b(hybrid (conference|event|format|mode)|in[- ]person|virtual(ly)? (conference|event|attend\w*|participa\w*|present\w*)|(fully|held) (online|virtual)|online (participation|presentation)s?)\b/i)),
  });
  return items;
}

export async function checkOfficialSite(id: string): Promise<SiteCheck> {
  const { events } = await conferences();
  // Only websites from the conference list are read, never an address sent by the browser.
  const event = events.find((e) => e.id === id);
  if (!event) throw new Error("This event is no longer in the list.");
  try {
    const home = await readPage(event.website);
    const more = await Promise.allSettled(datePages(home.html, home.url).map(readPage));
    const pages = [home, ...more.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))].map((p) => ({ url: p.url, text: pageText(p.html) }));
    return { pages: pages.map((p) => p.url), items: checkPages(event, pages), checkedAt: Date.now() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    const known = /^(The website|Unsupported)/.test(msg);
    return { pages: [], items: [], error: known ? `${msg}.` : "The website could not be read.", checkedAt: Date.now() };
  }
}

/* ---------------- Journals ---------------- */

interface Group {
  key: string;
  count: number;
}
interface Source {
  id: string;
  display_name: string;
  issn_l?: string | null;
  issn?: string[] | null;
  homepage_url?: string | null;
  host_organization_name?: string | null;
  is_in_doaj?: boolean;
}

interface SerialEntry {
  "dc:title"?: string;
  "prism:issn"?: string;
  "prism:eIssn"?: string;
  "subject-area"?: { "@code": string; $: string }[];
  link?: { "@ref": string; "@href": string }[];
  citeScoreYearInfoList?: {
    citeScoreYearInfo?: {
      "@year": string;
      "@status": string;
      citeScoreInformationList?: { citeScoreInfo?: { citeScore?: string; citeScoreSubjectRank?: { subjectCode: string; percentile: string }[] }[] }[];
    }[];
  };
}

/** The latest complete year's CiteScore and best subject percentile. Exported for tests. */
export function readCiteScore(entry: SerialEntry): NonNullable<JournalInfo["scopus"]> {
  const years = (entry.citeScoreYearInfoList?.citeScoreYearInfo ?? [])
    .filter((y) => y["@status"] === "Complete")
    .sort((a, b) => Number(b["@year"]) - Number(a["@year"]));
  const info = years[0]?.citeScoreInformationList?.[0]?.citeScoreInfo?.[0];
  const best = (info?.citeScoreSubjectRank ?? [])
    .map((s) => ({ code: s.subjectCode, pct: Number(s.percentile) }))
    .filter((s) => Number.isFinite(s.pct))
    .sort((a, b) => b.pct - a.pct)[0];
  const url = entry.link?.find((l) => l["@ref"] === "scopus-source")?.["@href"];
  return {
    indexed: true,
    url,
    ...(info && best
      ? {
          quartile: quartile(best.pct),
          percentile: best.pct,
          subject: entry["subject-area"]?.find((a) => a["@code"] === best.code)?.$,
          citeScore: info.citeScore,
          year: years[0]["@year"],
        }
      : {}),
  };
}

/** Asking for these alone is several times faster than the full record. */
const SCOPUS_FIELDS = "dc:title,prism:issn,prism:eIssn,link,subject-area,citeScoreYearInfoList";

type ScopusRank = JournalInfo["scopus"];
const scopusCache = new Map<string, { at: number; value: ScopusRank }>();

async function scopusEntries(issns: string[], key: string): Promise<SerialEntry[]> {
  const url = `https://api.elsevier.com/content/serial/title?issn=${issns.join(",")}&view=CITESCORE&count=25&field=${SCOPUS_FIELDS}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { "X-ELS-APIKey": key, Accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
    if (res.status === 429 && attempt <= 3) {
      await new Promise((r) => setTimeout(r, 700 * attempt));
      continue;
    }
    // Scopus answers 404 when it knows none of the ISSNs.
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Scopus ${res.status}`);
    const body = (await res.json()) as { "serial-metadata-response"?: { entry?: SerialEntry[] } };
    if (!body["serial-metadata-response"]) throw new Error("Scopus sent an unexpected answer");
    return body["serial-metadata-response"].entry ?? [];
  }
}

/** Official ranks for journals, given each one's ISSNs. null means "could not check", which is not "not indexed". */
async function scopusRanks(journals: string[][]): Promise<ScopusRank[]> {
  const key = process.env.ELSEVIER_API_KEY;
  const out: ScopusRank[] = journals.map((issns) => {
    const hit = scopusCache.get(issns[0]);
    return hit && Date.now() - hit.at < 24 * HOUR ? hit.value : null;
  });
  if (!key) return out;
  const todo = journals.map((issns, i) => ({ i, issns: issns.filter((x) => /^\d{4}-\d{3}[\dX]$/i.test(x)).slice(0, 3) })).filter((t) => out[t.i] === null && t.issns.length);
  const groups: (typeof todo)[] = [];
  for (let n = 0; n < todo.length; n += 8) groups.push(todo.slice(n, n + 8));
  await Promise.all(
    groups.map(async (group) => {
      const entries = await scopusEntries(group.flatMap((t) => t.issns), key).catch(() => null);
      if (!entries) return;
      for (const { i, issns } of group) {
        const entry = entries.find((e) => [e["prism:issn"], e["prism:eIssn"]].some((x) => x && issns.includes(x)));
        out[i] = entry ? readCiteScore(entry) : { indexed: false };
        scopusCache.set(issns[0], { at: Date.now(), value: out[i] });
      }
    }),
  );
  return out;
}

export async function journalsFor(topic: string): Promise<{ journals: JournalInfo[]; since: number; scopusChecked: boolean }> {
  const since = new Date().getFullYear() - 3;
  const withKey = (p: Record<string, string>) => {
    const params = new URLSearchParams(p);
    if (process.env.OPENALEX_API_KEY) params.set("api_key", process.env.OPENALEX_API_KEY);
    return params;
  };
  const clean = topic.replace(/[,:|!]/g, " ").replace(/\s+/g, " ").trim();
  const groups = await getJSON<{ group_by?: Group[] }>(
    `https://api.openalex.org/works?${withKey({
      filter: `title_and_abstract.search:${clean},from_publication_date:${since}-01-01,type:article,primary_location.source.type:journal`,
      group_by: "primary_location.source.id",
    })}`,
  );
  const top = (groups.group_by ?? []).filter((g) => /\/S\d+$/.test(g.key)).slice(0, 24);
  if (!top.length) return { journals: [], since, scopusChecked: Boolean(process.env.ELSEVIER_API_KEY) };
  const ids = top.map((g) => g.key.split("/").at(-1)!);
  const found = await getJSON<{ results: Source[] }>(
    `https://api.openalex.org/sources?${withKey({
      filter: `openalex:${ids.join("|")}`,
      "per-page": "25",
      select: "id,display_name,issn_l,issn,homepage_url,host_organization_name,is_in_doaj",
    })}`,
  );
  const byId = new Map(found.results.map((s) => [s.id, s]));
  const known = top.flatMap((g) => {
    const s = byId.get(g.key);
    // Preprint servers are sometimes filed as journals.
    return !s || /ssrn|arxiv|preprint|research square/i.test(s.display_name) ? [] : [{ s, count: g.count }];
  });
  const issns = known.map(({ s }) => [...new Set([s.issn_l, ...(s.issn ?? [])].filter((x): x is string => Boolean(x)))]);
  const ranks = await scopusRanks(issns);
  const journals: JournalInfo[] = known.map(({ s, count }, i) => ({
    id: s.id,
    name: s.display_name,
    publisher: s.host_organization_name ?? undefined,
    issn: issns[i][0],
    website: s.homepage_url && isPublicHttpUrl(s.homepage_url) ? s.homepage_url : undefined,
    papersOnTopic: count,
    doaj: Boolean(s.is_in_doaj),
    scopus: ranks[i],
  }));
  // Journals with an official ranking come first; the sort keeps the paper-count order within each group.
  const tier = (j: JournalInfo) => (j.scopus?.quartile ? 0 : j.scopus === null || j.scopus.indexed ? 1 : 2);
  journals.sort((a, b) => tier(a) - tier(b));
  return { journals, since, scopusChecked: journals.some((j) => j.scopus !== null) };
}
