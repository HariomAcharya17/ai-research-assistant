import "server-only";
import type { AccessReport, OpenCopy } from "@/lib/types";
import { isSamePaper } from "@/lib/evidence";
import { normalize } from "@/lib/text";
import { cleanDoi, getJSON, getText, str, titleKey, xml } from "./sources";

// Finds legal open copies of a paper: publisher open access, repositories and preprints.

interface Location {
  is_oa?: boolean;
  landing_page_url?: string | null;
  pdf_url?: string | null;
  version?: string | null;
  source?: { display_name?: string; is_suspected_hijacked?: boolean } | null;
}

const VERSIONS: Record<string, OpenCopy["version"]> = {
  publishedVersion: "published",
  acceptedVersion: "accepted",
  submittedVersion: "preprint",
};

const httpUrl = (u?: string | null) => (u && /^https?:\/\//i.test(u) ? u : undefined);

async function fromOpenAlex(doi: string) {
  const params = new URLSearchParams({ select: "open_access,locations,ids" });
  if (process.env.OPENALEX_API_KEY) params.set("api_key", process.env.OPENALEX_API_KEY);
  const w = await getJSON<{ open_access?: { oa_status?: string }; locations?: Location[] }>(
    `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?${params}`,
  );
  const copies = (w.locations ?? []).flatMap((l): OpenCopy[] => {
    const url = httpUrl(l.landing_page_url) ?? httpUrl(l.pdf_url);
    if (!l.is_oa || !url || l.source?.is_suspected_hijacked) return [];
    return [
      {
        url,
        pdfUrl: httpUrl(l.pdf_url),
        host: l.source?.display_name ?? new URL(url).hostname,
        version: VERSIONS[l.version ?? ""] ?? "unknown",
        source: "OpenAlex",
      },
    ];
  });
  return { copies, closed: w.open_access?.oa_status === "closed" };
}

async function fromUnpaywall(doi: string): Promise<OpenCopy[]> {
  const email = process.env.CONTACT_EMAIL!;
  const j = await getJSON<{ oa_locations?: { url?: string; url_for_pdf?: string | null; version?: string; repository_institution?: string | null; host_type?: string }[] }>(
    `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
  );
  return (j.oa_locations ?? []).flatMap((l): OpenCopy[] => {
    const url = httpUrl(l.url);
    return url
      ? [
          {
            url,
            pdfUrl: httpUrl(l.url_for_pdf),
            host: l.repository_institution ?? new URL(url).hostname,
            version: VERSIONS[l.version ?? ""] ?? "unknown",
            source: "Unpaywall",
          },
        ]
      : [];
  });
}

interface Entry {
  id?: string;
  title?: unknown;
  author?: { name?: unknown }[];
  summary?: unknown;
}

const surname = (name: string) => normalize(name.includes(",") ? name.split(",")[0] : name).split(" ").at(-1) ?? "";

/** A preprint counts only when the whole title matches and at least one author's surname does. */
export function samePaper(a: { title: string; authors: string[] }, b: { title: string; authors: string[] }): boolean {
  if (titleKey(a.title) !== titleKey(b.title)) return false;
  const names = new Set(a.authors.map(surname).filter((s) => s.length > 1));
  return b.authors.some((n) => names.has(surname(n)));
}

export async function fromArxiv(title: string, authors: string[]): Promise<string | undefined> {
  const q = normalize(title).replace(/-/g, " ");
  if (q.length < 15 || !authors.length) return undefined;
  const feed = xml.parse(
    await getText(`https://export.arxiv.org/api/query?${new URLSearchParams({ search_query: `ti:"${q}"`, max_results: "5" })}`),
  ) as { feed?: { entry?: Entry[] } };
  const hit = (feed.feed?.entry ?? []).find((e) =>
    samePaper(
      { title, authors },
      { title: String(e.title ?? "").replace(/\s+/g, " "), authors: (e.author ?? []).map((x) => str(x.name) ?? "").filter(Boolean) },
    ),
  );
  return hit?.id?.replace(/^https?:\/\/arxiv\.org\/abs\//, "").replace(/v\d+$/, "");
}

const arxivIdOf = (url: string) => /arxiv\.org\/(?:abs|pdf)\/([^?#]+?)(?:v\d+)?(?:\.pdf)?$/i.exec(url)?.[1];

/** Ask arXiv what these ids are, and split them into this paper and other papers. */
async function checkArxivIds(ids: string[], paper: { title: string; authors: string[]; abstract?: string }) {
  const feed = xml.parse(
    await getText(`https://export.arxiv.org/api/query?${new URLSearchParams({ id_list: ids.join(","), max_results: String(ids.length) })}`),
  ) as { feed?: { entry?: Entry[] } };
  const right = new Set<string>();
  const wrong = new Set<string>();
  let wrongAbstract = false;
  const start = (s: string) => normalize(s).replace(/[\s-]/g, "").slice(0, 150);
  for (const e of feed.feed?.entry ?? []) {
    const id = arxivIdOf(e.id ?? "");
    if (!id) continue;
    const text = [str(e.title) ?? String(e.title ?? ""), ...(e.author ?? []).map((a) => str(a.name) ?? "")].join(" ");
    const same = isSamePaper(text, paper, true);
    (same ? right : wrong).add(id);
    if (!same && paper.abstract && start(paper.abstract).length > 60 && start(String(e.summary ?? "")) === start(paper.abstract)) wrongAbstract = true;
  }
  return { right, wrong, wrongAbstract };
}

export async function findOpenCopies(paper: { doi?: string; title: string; authors: string[]; abstract?: string; arxivId?: string }): Promise<AccessReport> {
  const doi = cleanDoi(paper.doi);
  const checked: string[] = [];
  const run = async <T>(name: string, job: Promise<T>): Promise<T | undefined> => {
    try {
      const r = await job;
      checked.push(name);
      return r;
    } catch {
      return undefined; // a source that did not answer is left out of "checked"
    }
  };
  const [oa, unpaywall, arxivId] = await Promise.all([
    doi ? run("OpenAlex", fromOpenAlex(doi)) : undefined,
    doi && process.env.CONTACT_EMAIL ? run("Unpaywall", fromUnpaywall(doi)) : undefined,
    run("arXiv", fromArxiv(paper.title, paper.authors)),
  ]);

  let copies = [...(oa?.copies ?? []), ...(unpaywall ?? [])];
  // Indexes sometimes attach another paper's arXiv link, so each one is confirmed with arXiv itself.
  const linked = [...new Set([paper.arxivId?.replace(/v\d+$/, ""), ...copies.map((c) => arxivIdOf(c.url))].filter((x): x is string => Boolean(x) && x !== arxivId))];
  const verdict = linked.length ? await checkArxivIds(linked, paper).catch(() => null) : null;
  copies = copies.filter((c) => {
    const id = arxivIdOf(c.url);
    return !id || id === arxivId || verdict?.right.has(id);
  });
  if (arxivId && !copies.some((c) => /arxiv\.org/i.test(c.url)))
    copies.push({
      url: `https://arxiv.org/abs/${arxivId}`,
      pdfUrl: `https://arxiv.org/pdf/${arxivId}`,
      host: "arXiv",
      version: "preprint",
      source: "arXiv (same title and author)",
    });
  const key = (c: OpenCopy) => c.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").toLowerCase();
  const unique = [...new Map(copies.map((c) => [key(c), c])).values()];
  const order = { published: 0, accepted: 1, preprint: 2, unknown: 3 };
  unique.sort((a, b) => order[a.version] - order[b.version]);
  return { status: unique.length ? "open" : oa?.closed ? "closed" : "unknown", copies: unique.slice(0, 6), arxivId, checked, ...(verdict?.wrong.size ? { rejected: [...verdict.wrong], wrongAbstract: verdict.wrongAbstract } : {}) };
}
