// Deterministic checks that AI output is backed by the paper's own text.

import { containsLoose, normalize, words } from "./text";

/**
 * Whether a document's opening text belongs to the paper with this title and these authors.
 * Open-access indexes sometimes link a DOI to an unrelated file, and quotes from it would look genuine.
 */
export function isSamePaper(opening: string, paper: { title: string; authors: string[] }, needAuthor = false): boolean {
  // Spaces are removed because PDFs often break words apart.
  const text = normalize(opening).replace(/[\s-]/g, "");
  const title = [...new Set(words(paper.title.replace(/[-\u2010\u2011]/g, " ")).filter((w) => w.length > 3))];
  const names = paper.authors.map((a) => words(a.includes(",") ? a.split(",")[0] : a).at(-1)?.replace(/-/g, "") ?? "").filter((n) => n.length > 2);
  const author = names.some((n) => text.includes(n));
  if (needAuthor && names.length && !author) return false;
  // A title in another script cannot be compared, so only the authors can decide.
  if (!title.length) return author || !names.length;
  const share = title.filter((w) => text.includes(w)).length / title.length;
  return share >= 0.7 || (author && share >= 0.4);
}

/**
 * The part of an AI-given quote that really is in the text, or null.
 * Models join separate sentences with an ellipsis; a joined quote is never shown as one,
 * so only its longest unbroken piece is kept, and only if it is long enough to mean something.
 */
export function verifiedQuote(text: string, quote: string): string | null {
  // Hyphens vary between a PDF's text and the model's output.
  const flat = (s: string) => s.replace(/[\u2010\u2011-]/g, " ");
  const parts = quote.split(/\[?(?:…|\.{3,})\]?/).map((p) => p.trim()).filter(Boolean);
  const least = parts.length > 1 ? 8 : 5;
  const pieces = parts.filter((p) => words(p).length >= least && containsLoose(flat(text), flat(p)));
  return pieces.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Numbers of two or more digits, decimals and percentages; single digits are too common to check. */
export function numbersIn(text: string): string[] {
  const found = text.match(/\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? [];
  return [...new Set(found.map((n) => n.replace(/,/g, "")).filter((n) => n.length > 1))];
}

/** Numbers in `claim` that none of the source texts contain. */
export function unsupportedNumbers(claim: string, sources: string[]): string[] {
  // "7.0" and "7" are kept apart: a rounded or different figure is not the same evidence.
  const key = (n: string) => `${Number(n)}${n.includes(".") ? "d" : ""}`;
  const known = new Set(sources.flatMap(numbersIn).map(key));
  return numbersIn(claim).filter((n) => !known.has(key(n)));
}

/** A short warning when a claim has no source, or gives a number its source does not. */
export function claimWarning(claim: string, sources: string[]): string | undefined {
  if (!sources.length) return "No source passage given";
  const bad = unsupportedNumbers(claim, sources);
  return bad.length ? `Not in the cited passage: ${bad.join(", ")}` : undefined;
}

/** Things a paper can fail to report, with the words that would appear if it did report them. */
export const REPORTING_CHECKS = {
  code: {
    statement: "No shared code was found.",
    terms: ["github", "gitlab", "bitbucket", "zenodo", "source code", "our code", "the code", "code is", "code are", "code and", "code for", "code available", "open source", "open-source", "implementation is available"],
  },
  uncertainty: {
    statement: "No measure of statistical uncertainty was found.",
    terms: ["confidence interval", "95% ci", "standard deviation", "standard error", "error bar", "p-value", "p value", "p <", "p<", "p =", "±", "statistically significant", "statistical significance", "significance test", "variance", "credible interval", "interquartile", "t-test", "anova", "bootstrap"],
  },
  power: {
    statement: "No sample size justification was found.",
    terms: ["power analysis", "power calculation", "statistical power", "sample size", "g*power"],
  },
  ethics: {
    statement: "No ethics approval or consent statement was found.",
    terms: ["ethic", "institutional review board", "irb", "informed consent", "helsinki"],
  },
} as const;
export type ReportingCheck = keyof typeof REPORTING_CHECKS;

/** True when none of the check's words are anywhere in the text. */
export function notReported(check: ReportingCheck, text: string): boolean {
  const flat = text.toLowerCase().replace(/[\u2010\u2011]/g, "-").replace(/\s+/g, " ");
  return REPORTING_CHECKS[check].terms.every((t) => !flat.includes(t));
}

const LIMITING = /\b(no|not|none|never|only|solely|exclusively|merely|just|limited|restricted|single|lacks?|lacking|absence|absent|without|cannot|fails? to|omits?|neither|nor|unclear|unreported|insufficient|small|few|narrow)\b|n['’]t\b/i;

/**
 * True when a criticism says something is missing or limited but its quote does not.
 * A sentence about one dataset, for example, does not prove that no other was used.
 */
export function overclaims(observation: string, quote: string): boolean {
  return LIMITING.test(observation) && !LIMITING.test(quote);
}
