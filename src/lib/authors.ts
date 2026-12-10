// Parsing for the author, title and DOI search box. Shared by the client and tests.

/** A DOI, bare or as a doi.org link or "doi:" reference; group 1 is the bare DOI. */
export const DOI_RE = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i;

/** Split typed co-authors on ";", "," , " and ", "&" or new lines. */
export function splitAuthors(text: string): string[] {
  const parts = text
    .split(/\s*(?:;|\n|&|\band\b)\s*/i)
    .flatMap((part) => {
      // "LeCun, Y." is one name written surname-first; "Yann LeCun, Yoshua Bengio" and "Hinton, Bengio" are two.
      const bits = part.split(/\s*,\s*/).filter(Boolean);
      const surnameFirst = bits.length === 2 && !/\s/.test(bits[0]) && /^([A-Z]\.?\s*-?){1,3}$/.test(bits[1]);
      return surnameFirst ? [`${bits[1]} ${bits[0]}`] : bits;
    })
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 2);
  return [...new Set(parts)].slice(0, 6);
}
