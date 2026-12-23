import "server-only";
import { isSamePaper } from "@/lib/evidence";
import { cellText, htmlPassages, parseTables, type PaperTable } from "@/lib/tables";
import type { Passage } from "@/lib/types";
import { fromArxiv } from "./access";
import { jatsToPassages } from "./fulltext";
import { UA } from "./sources";

const MAX_CHARS = 6_000_000;

async function page(url: string): Promise<string | null> {
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25_000) });
  return res.ok ? (await res.text()).slice(0, MAX_CHARS) : null;
}

export interface TableSource {
  tables: PaperTable[];
  /** The paper's text from the same page, when there is enough of it to be the full paper. */
  passages?: Passage[];
  source?: string;
  url?: string;
}

/** Result tables from the paper's own web version. An empty list means none could be read. */
export async function findTables(p: { arxivId?: string; pmcid?: string; doi?: string; title: string; authors: string[] }): Promise<TableSource> {
  const read = async (source: string, url: string, link: string, front: (doc: string) => string): Promise<TableSource | null> => {
    const doc = await page(url).catch(() => null);
    // A wrong link would bring in another paper's numbers, so the title and authors must match.
    if (!doc || !isSamePaper(front(doc), p)) return null;
    const tables = parseTables(doc);
    const passages = source === "arXiv" ? htmlPassages(doc) : jatsToPassages(doc);
    const full = passages.length >= 8;
    return tables.length || full ? { tables, ...(full ? { passages } : {}), source, url: link } : null;
  };

  const pmc = p.pmcid && /^(?:PMC)?(\d+)$/i.exec(p.pmcid)?.[1];
  if (pmc) {
    const r = await read("PubMed Central", `https://www.ebi.ac.uk/europepmc/webservices/rest/PMC${pmc}/fullTextXML`, `https://europepmc.org/article/PMC/PMC${pmc}`, (d) =>
      cellText((/<front[\s>][\s\S]*?<\/front>/.exec(d)?.[0] ?? "").replace(/></g, "> <")),
    );
    if (r) return r;
  }
  const fromDoi = p.doi ? /^10\.48550\/arxiv\.(.+)$/i.exec(p.doi)?.[1] : undefined;
  const id = p.arxivId ?? fromDoi ?? (await fromArxiv(p.title, p.authors).catch(() => undefined));
  if (id && /^[\w.\-/]+$/.test(id)) {
    const front = (d: string) => {
      const at = d.search(/class="[^"]*ltx_title_document/);
      return at < 0 ? "" : cellText(d.slice(at - 200, at + 9000).replace(/></g, "> <"));
    };
    for (const base of ["https://arxiv.org/html/", "https://ar5iv.labs.arxiv.org/html/"]) {
      const r = await read("arXiv", base + id, `https://arxiv.org/abs/${id}`, front);
      if (r) return r;
    }
  }
  return { tables: [] };
}
