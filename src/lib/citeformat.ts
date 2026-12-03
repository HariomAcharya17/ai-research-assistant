// Local reference formatting. Used for Vancouver (doi.org has no Vancouver style, so the
// registry's CSL-JSON record is formatted here) and for items without a DOI record.
// Output may contain <i> markup, like the doi.org formatter's.

export interface RefName {
  family: string;
  given: string;
}

export interface RefData {
  authors: RefName[];
  title: string;
  year?: number;
  container?: string;
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  doi?: string;
  url?: string;
}

/** "Misgina Tsighe Hagos" → { given: "Misgina Tsighe", family: "Hagos" }; "Hagos, M. T." handled too. */
export function splitName(full: string): RefName {
  const s = full.trim().replace(/\s+/g, " ");
  if (s.includes(",")) {
    const [family, given] = s.split(",", 2).map((x) => x.trim());
    return { family, given: given ?? "" };
  }
  const parts = s.split(" ");
  if (parts.length === 1) return { family: s, given: "" };
  // Keep lowercase particles with the family name: "Ludwig van Beethoven" → "van Beethoven".
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|der|den|de|del|della|da|di|du|la|le|bin|al|el)$/i.test(parts[i - 1])) i--;
  return { family: parts.slice(i).join(" "), given: parts.slice(0, i).join(" ") };
}

const initials = (given: string, sep: string, dot: boolean) =>
  given
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((g) =>
      g
        .split("-")
        .map((h) => h[0]?.toUpperCase() + (dot ? "." : ""))
        .join("-"),
    )
    .join(sep);

const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const doiUrl = (doi: string) => `https://doi.org/${doi}`;

function link(r: RefData): string {
  return r.doi ? doiUrl(r.doi) : (r.url ?? "");
}

function joinList(items: string[], and: string, oxford: boolean): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]}${oxford && and === "&" ? "," : ""} ${and} ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, ${and} ${items.at(-1)}`;
}

function volIssuePages(r: RefData, style: "apa" | "plain"): string {
  let out = "";
  if (r.volume) out += style === "apa" ? `<i>${r.volume}</i>` : r.volume;
  if (r.issue) out += `(${r.issue})`;
  if (r.page) out += `${out ? ", " : ""}${r.page}`;
  return out;
}

function apa(r: RefData): string {
  const names = r.authors.map((a) => `${a.family}${a.given ? `, ${initials(a.given, " ", true)}` : ""}`);
  const who =
    names.length === 0
      ? ""
      : names.length > 20
        ? `${names.slice(0, 19).join(", ")}, … ${names.at(-1)}`
        : joinList(names, "&", true);
  const year = `(${r.year ?? "n.d."}).`;
  const head = who ? `${end(who)} ${year} ${end(r.title)}` : `${end(r.title)} ${year}`;
  const vip = volIssuePages(r, "apa");
  const container = r.container ? ` <i>${r.container}</i>${vip ? `, ${vip}` : ""}.` : "";
  const l = link(r);
  return `${head}${container}${l ? ` ${l}` : ""}`;
}

function ieee(r: RefData): string {
  const names = r.authors.map((a) => `${a.given ? `${initials(a.given, " ", true)} ` : ""}${a.family}`);
  const who = names.length > 6 ? `${names[0]} et al.` : joinList(names, "and", true);
  const parts = [`“${r.title},”`];
  if (r.container) parts.push(`<i>${r.container}</i>,`);
  if (r.volume) parts.push(`vol. ${r.volume},`);
  if (r.issue) parts.push(`no. ${r.issue},`);
  if (r.page) parts.push(`pp. ${r.page},`);
  parts.push(`${r.year ?? "n.d."}`);
  let s = `${who ? `${who}, ` : ""}${parts.join(" ")}`;
  s += r.doi ? `, doi: ${r.doi}.` : r.url ? `. [Online]. Available: ${r.url}` : ".";
  return s;
}

function mla(r: RefData): string {
  const a = r.authors;
  const first = a[0] ? `${a[0].family}${a[0].given ? `, ${a[0].given}` : ""}` : "";
  const who =
    a.length === 0 ? "" : a.length === 1 ? first : a.length === 2 ? `${first}, and ${a[1].given} ${a[1].family}`.trim() : `${first}, et al`;
  let s = who ? `${end(who)} ` : "";
  s += `“${end(r.title)}”`;
  if (r.container) s += ` <i>${r.container}</i>,`;
  if (r.volume) s += ` vol. ${r.volume},`;
  if (r.issue) s += ` no. ${r.issue},`;
  s += ` ${r.year ?? "n.d."}`;
  if (r.page) s += `, pp. ${r.page}`;
  const l = r.doi ? doiUrl(r.doi) : r.url;
  return `${s}${l ? `, ${l}` : ""}.`;
}

function chicago(r: RefData): string {
  const a = r.authors;
  const names = a.map((n, i) => (i === 0 ? `${n.family}${n.given ? `, ${n.given}` : ""}` : `${n.given} ${n.family}`.trim()));
  const who = names.length > 10 ? `${names.slice(0, 7).join(", ")}, et al` : joinList(names, "and", true);
  let s = `${who ? `${end(who)} ` : ""}${r.year ?? "n.d."}. “${end(r.title)}”`;
  if (r.container) s += ` <i>${r.container}</i>`;
  if (r.volume) s += ` ${r.volume}`;
  if (r.issue) s += ` (${r.issue})`;
  if (r.page) s += `: ${r.page}`;
  s = end(s);
  const l = link(r);
  return `${s}${l ? ` ${l}.` : ""}`;
}

function harvard(r: RefData): string {
  const names = r.authors.map((n) => `${n.family}${n.given ? `, ${initials(n.given, "", true)}` : ""}`);
  const who = names.length > 3 ? `${names[0]} et al.` : joinList(names, "and", false);
  let s = `${who ? `${who} ` : ""}(${r.year ?? "n.d."}) ‘${r.title}’`;
  if (r.container) s += `, <i>${r.container}</i>`;
  if (r.volume) s += `, ${r.volume}`;
  if (r.issue) s += `(${r.issue})`;
  if (r.page) s += `, pp. ${r.page}`;
  s += ".";
  if (r.doi) s += ` doi:${r.doi}.`;
  else if (r.url) s += ` Available at: ${r.url}.`;
  return s;
}

function vancouver(r: RefData): string {
  const names = r.authors.map((n) => `${n.family}${n.given ? ` ${initials(n.given, "", false)}` : ""}`);
  const who = names.length > 6 ? `${names.slice(0, 6).join(", ")}, et al` : names.join(", ");
  let s = `${who ? `${end(who)} ` : ""}${end(r.title)}`;
  if (r.container) s += ` ${end(r.container)}`;
  s += ` ${r.year ?? "n.d."}`;
  if (r.volume) s += `;${r.volume}`;
  if (r.issue) s += `(${r.issue})`;
  if (r.page) s += `:${r.page}`;
  s += ".";
  if (r.doi) s += ` doi:${r.doi}`;
  else if (r.url) s += ` Available from: ${r.url}`;
  return s;
}

function bibtex(r: RefData): string {
  const key = `${(r.authors[0]?.family ?? "anon").normalize("NFKD").replace(/[^A-Za-z0-9]/g, "")}${r.year ?? ""}`;
  const esc = (s: string) => s.replace(/[{}]/g, "");
  const fields: [string, string | undefined][] = [
    ["title", r.title],
    ["author", r.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join(" and ")],
    ["journal", r.container],
    ["year", r.year?.toString()],
    ["volume", r.volume],
    ["number", r.issue],
    ["pages", r.page?.replace(/[–-]/, "--")],
    ["publisher", r.publisher],
    ["doi", r.doi],
    ["url", r.doi ? undefined : r.url],
  ];
  const body = fields
    .filter(([, v]) => v)
    .map(([k, v]) => `  ${k} = {${esc(v!)}}`)
    .join(",\n");
  return `@${r.container ? "article" : "misc"}{${key},\n${body}\n}`;
}

export function formatReference(r: RefData, style: string): string {
  switch (style) {
    case "ieee":
      return ieee(r);
    case "modern-language-association":
      return mla(r);
    case "chicago-author-date":
      return chicago(r);
    case "harvard-cite-them-right":
      return harvard(r);
    case "vancouver":
      return vancouver(r);
    case "bibtex":
      return bibtex(r);
    default:
      return apa(r);
  }
}

/** Read a CSL-JSON record (as served by doi.org for Crossref and DataCite DOIs). */
export function fromCslJson(c: Record<string, unknown>): RefData | null {
  const str = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : undefined);
  const title = str(c.title)?.replace(/\s+/g, " ").trim();
  if (!title) return null;
  const people = Array.isArray(c.author) ? (c.author as Record<string, unknown>[]) : [];
  const authors = people
    .map((p) =>
      typeof p.family === "string"
        ? { family: p.family, given: typeof p.given === "string" ? p.given : "" }
        : typeof p.literal === "string"
          ? { family: p.literal, given: "" }
          : null,
    )
    .filter((x): x is RefName => x !== null);
  const dateOf = (k: string) => (c[k] as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0]?.[0];
  const year = dateOf("issued") ?? dateOf("published-print") ?? dateOf("published-online") ?? dateOf("created");
  const num = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : undefined);
  return {
    authors,
    title,
    year: typeof year === "number" ? year : undefined,
    container: str(c["container-title"]) || undefined,
    volume: num(c.volume),
    issue: num(c.issue),
    page: num(c.page),
    publisher: str(c.publisher),
    doi: str(c.DOI),
    url: str(c.URL),
  };
}
