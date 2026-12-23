import { decodeEntities } from "./text";
import type { Passage } from "./types";

// Reads result tables from a paper's own HTML (arXiv) or XML (PubMed Central).
// Values are copied from table cells by code. No AI is involved, so none can be invented.

export interface PaperTable {
  id: string;
  /** "Table 2", when the paper numbers it. */
  label: string;
  caption: string;
  /** Header rows and body rows on one grid, with merged cells repeated. */
  head: string[][];
  rows: string[][];
}

export interface TableCell {
  tableId: string;
  row: number;
  col: number;
  /** Text cells to the left, and any group heading above the row. */
  rowLabel: string;
  /** Header texts above the cell, outermost first. */
  column: string;
  raw: string;
  value: number;
  percent: boolean;
  /** The ± part, when given. */
  spread?: number;
}

/** Turn simple LaTeX into readable text. */
function plainTex(tex: string): string {
  return tex
    .replace(/\\(?:scriptstyle|scriptsize|footnotesize|small|tiny|displaystyle|textstyle|normalsize|large)\b\s*/g, "")
    .replace(/\\ast\b/g, "*")
    .replace(/\\(?:mathbf|mathrm|textbf|text|mathit|boldsymbol|bm|underline|operatorname|textit|mathcal|mathbb|bf|rm)\b\s*/g, "")
    .replace(/\\pm/g, "±")
    .replace(/\\times/g, "×")
    .replace(/\\cdot/g, "·")
    .replace(/\\(?:uparrow)/g, "↑")
    .replace(/\\(?:downarrow)/g, "↓")
    .replace(/\\(?:sim|approx)/g, "~")
    .replace(/\\(?:geq?|geqslant)/g, "≥")
    .replace(/\\(?:leq?|leqslant)/g, "≤")
    .replace(/\\%/g, "%")
    .replace(/\\(?:long)?(?:rightarrow|to)\b/g, "→")
    .replace(/\\bullet\b/g, "•")
    .replace(/\\circ\b/g, "°")
    .replace(/\\checkmark\b/g, "✓")
    .replace(/\\(?:dagger)/g, "†")
    .replace(/\\(?:ddagger)/g, "‡")
    .replace(/\\([a-zA-Z]+)/g, "$1")
    .replace(/\\[,;:! ]/g, " ")
    .replace(/[{}]/g, "");
}

export function cellText(html: string): string {
  return decodeEntities(
    html
      .replace(/<math\b[^>]*?\balttext="([^"]*)"[^>]*>[\s\S]*?<\/math>/g, (_, tex: string) => ` ${plainTex(decodeEntities(tex))} `)
      .replace(/<(?:tex-math|annotation)\b[\s\S]*?<\/(?:tex-math|annotation)>/g, "")
      // Footnotes and citations are not part of the value.
      .replace(/<(?:cite|xref)\b[^>]*>[\s\S]*?<\/(?:cite|xref)>/g, "")
      .replace(/<span[^>]*class="[^"]*ltx_note[^"]*"[\s\S]*?<\/span><\/span><\/span>/g, "")
      // Raised digits stay apart from the number before them: 224² is not 2242, and 81.3 with footnote 1 is not 81.31.
      .replace(/<sup\b[^>]*>((?:\s|<[^>]+>)*[−+-]?\d[\s\S]*?)<\/sup>/g, "^$1")
      .replace(/<br\s*\/?>/g, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[\u00a0\u2009\u200a\u2061\u2062\u200b]/g, " ")
    .replace(/\u2212/g, "-")
    .replace(/\s*\[\s*[;,\s]*\]|\(\s*[;,\s]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The text of an arXiv web page as passages, with formulas and powers kept (a PDF turns 10^4 into 104). */
export function htmlPassages(doc: string, target = 900): Passage[] {
  const out: Passage[] = [];
  let section = "Abstract";
  let buf = "";
  const flush = () => {
    if (buf.length > 60) out.push({ id: `w${out.length + 1}`, section, text: buf });
    buf = "";
  };
  const prose = (html: string) => cellText(html.replace(/<\/?cite\b[^>]*>/g, "")).replace(/\s+([,.;:)])/g, "$1");
  const body = doc.replace(/<table\b[\s\S]*?<\/table>/g, " ").replace(/<section[^>]*class="[^"]*ltx_bibliography[\s\S]*?<\/section>/g, "");
  for (const m of body.matchAll(/<h[2-6][^>]*class="[^"]*ltx_title_(?:section|subsection|appendix)\b[^>]*>([\s\S]*?)<\/h[2-6]>|<p[^>]*class="[^"]*\bltx_p\b[^>]*>([\s\S]*?)<\/p>/g)) {
    if (m[1] !== undefined) {
      const title = prose(m[1]).replace(/^(?:Appendix\s+)?[A-Z\d]+(?:\.\d+)*\.?\s+(?=\S)/, (s) => (/\d|^[A-Z]\s|^Appendix/.test(s) ? "" : s)).slice(0, 80);
      if (!title) continue;
      flush();
      section = title;
    } else {
      const t = prose(m[2]);
      if (!t) continue;
      buf += (buf ? " " : "") + t;
      if (buf.length >= target) flush();
    }
  }
  flush();
  return out.filter((p) => p.text.length <= 4000).slice(0, 400);
}

/** Contents of the element that starts at `start`, allowing the same tag to be nested. */
function element(html: string, tag: string, start: number): { inner: string; end: number } {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  re.lastIndex = start;
  let depth = 0;
  let open = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (!m[1]) {
      if (depth++ === 0) open = re.lastIndex;
    } else if (--depth === 0) return { inner: html.slice(open, m.index), end: re.lastIndex };
  }
  return { inner: html.slice(open), end: html.length };
}

function parseGrid(table: string): { head: string[][]; rows: string[][] } | null {
  const grid: string[][] = [];
  const headerRow: boolean[] = [];
  const pending: { left: number; text: string }[] = [];
  const theadEnd = table.lastIndexOf("</thead>");
  for (const m of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row: string[] = [];
    const cells = [...m[1].matchAll(/<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/g)];
    const carry = () => {
      while (pending[row.length]?.left > 0) {
        const p = pending[row.length];
        p.left--;
        row.push(p.text);
      }
    };
    for (const [, , attrs, inner] of cells) {
      carry();
      const span = (n: string) => Math.min(40, Math.max(1, Number(new RegExp(`${n}="(\\d+)"`).exec(attrs)?.[1] ?? 1)));
      const text = cellText(inner);
      const down = span("rowspan") - 1;
      for (let k = span("colspan"); k > 0; k--) {
        if (down) pending[row.length] = { left: down, text };
        row.push(text);
      }
    }
    carry();
    if (!row.some(Boolean)) continue;
    grid.push(row);
    const allHeader = cells.length > 0 && cells.every(([, tag, attrs, inner]) => (tag === "th" && !/ltx_th_row(?!.*ltx_th_column)/.test(attrs)) || !cellText(inner));
    // A row that already holds decimals is data, even when the page marks it as a header.
    const hasData = row.some((c, i) => i > 0 && /\d\.\d/.test(c) && parseValue(c));
    headerRow.push(!hasData && ((theadEnd >= 0 && (m.index ?? 0) < theadEnd) || allHeader));
    if (grid.length > 200) break;
  }
  let h = 0;
  while (h < grid.length && headerRow[h]) h++;
  // Without marked headers, the rows before the first number are the header.
  if (!h) while (h < grid.length - 1 && h < 3 && !grid[h].some((c) => parseValue(c))) h++;
  if (!h || h >= grid.length) return null;
  const width = Math.max(...grid.map((r) => r.length));
  if (width < 2 || width > 40) return null;
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill("")];
  return { head: grid.slice(0, h).map(pad), rows: grid.slice(h).map(pad) };
}

/** A table cell that holds one number, optionally with %, ± or a footnote mark. */
export function parseValue(text: string): { value: number; percent: boolean; spread?: number } | null {
  const m = /^[~<>≈≤≥]?\s*([-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-+]?\d*\.?\d+)\s*(%)?\s*(?:(?:±|\+\/-)\s*(\d*\.?\d+)\s*(%)?)?\s*[*†‡§¶↑↓a-d]{0,3}$/.exec(text.trim());
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(value) ? { value, percent: Boolean(m[2] || m[4]), ...(m[3] ? { spread: Number(m[3]) } : {}) } : null;
}

/**
 * The tables in a figure, outermost first. A small table inside a cell only breaks a heading over
 * lines, so it becomes text. A large one is a table of its own inside a layout table.
 */
function tablesIn(html: string, open: RegExp): string[] {
  const out: string[] = [];
  let pos = 0;
  while (pos < html.length) {
    const at = html.slice(pos).search(open);
    if (at < 0) break;
    const t = element(html, "table", pos + at);
    pos = t.end;
    let flat = t.inner;
    let large = false;
    for (let guard = 0; guard < 2000; guard++) {
      const inside = /<table\b/.exec(flat);
      if (!inside) break;
      const cell = element(flat, "table", inside.index);
      if ((cell.inner.match(/<tr\b/g) ?? []).length > 4) {
        large = true;
        break;
      }
      flat = `${flat.slice(0, inside.index)}${cell.inner.replace(/<\/?(?:table|tbody|thead|tr|td|th)\b[^>]*>/g, " ")}${flat.slice(cell.end)}`;
    }
    if (large) out.push(...tablesIn(t.inner, open));
    else out.push(flat);
  }
  return out;
}

export function parseTables(doc: string): PaperTable[] {
  const out: PaperTable[] = [];
  const add = (label: string, caption: string, table: string) => {
    const grid = parseGrid(table);
    if (!grid || !grid.rows.some((r) => r.some((c) => parseValue(c)))) return;
    // Some pages hold the same table twice, once for wide and once for narrow screens.
    if (out.some((t) => JSON.stringify([t.head, t.rows]) === JSON.stringify([grid.head, grid.rows]))) return;
    out.push({ id: `t${out.length + 1}`, label, caption: caption.slice(0, 900), ...grid });
  };
  // arXiv: <figure class="ltx_table">. PubMed Central: <table-wrap>.
  const wrappers = /<(figure)\b[^>]*class="[^"]*\bltx_table\b[^"]*"[^>]*>|<(table-wrap)\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = wrappers.exec(doc)) && out.length < 40) {
    const { inner, end } = element(doc, m[1] ?? m[2], m.index);
    // A figure holding several captioned tables is read one inner table at a time.
    if (m[1] && /<figure\b[^>]*class="[^"]*\bltx_table\b/.test(inner)) continue;
    wrappers.lastIndex = end;
    const captions = [...inner.matchAll(/<(figcaption|caption)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((c) => cellText(c[2]));
    const xmlLabel = cellText(/<label\b[^>]*>([\s\S]*?)<\/label>/.exec(inner)?.[1] ?? "");
    const found = tablesIn(inner, m[1] ? /<table\b[^>]*\bltx_tabular\b/ : /<table\b/);
    found.forEach((table, nth) => {
      // Two tables side by side have a caption each; otherwise the first caption covers all.
      const text = captions[captions.length === found.length ? nth : 0] ?? "";
      const label = xmlLabel || /^Table\s+[\dA-Z.]+/i.exec(text)?.[0] || "Table";
      add(label.replace(/[.:]$/, ""), text.replace(/^Table\s+[\dA-Z.]+\s*[:.]?\s*/i, ""), table);
    });
  }
  return out;
}

/** Every number in a table with the labels that give it meaning. */
export function tableCells(t: PaperTable): TableCell[] {
  const cells: TableCell[] = [];
  let group = "";
  t.rows.forEach((row, r) => {
    const filled = [...new Set(row.filter(Boolean))];
    // One text across the whole row is a heading for the rows below it.
    if (filled.length === 1 && !parseValue(filled[0])) {
      group = filled[0];
      return;
    }
    const first = row.findIndex((c, i) => i > 0 && (parseValue(c) || /^[-–—]?$/.test(c)));
    const labels = [...new Set(row.slice(0, first < 0 ? 1 : first).filter(Boolean))];
    if (!labels.length) return;
    row.forEach((raw, c) => {
      if (c < labels.length && c < first) return;
      const v = c > 0 ? parseValue(raw) : null;
      if (!v) return;
      const column = [...new Set(t.head.map((h) => h[c]).filter(Boolean))].join(" / ");
      // A number whose column has no heading cannot be interpreted.
      if (!column) return;
      cells.push({ tableId: t.id, row: r, col: c, rowLabel: [group, ...labels].filter(Boolean).join(" / "), column, raw, ...v });
    });
  });
  return cells;
}
