import { describe, expect, it } from "vitest";
import { formatReference, fromCslJson, splitName, type RefData } from "./citeformat";
import { toPassages } from "./passages";

const ref: RefData = {
  authors: [
    { family: "Hagos", given: "Misgina Tsighe" },
    { family: "Kant", given: "Shri" },
  ],
  title: "Transfer learning based detection of diabetic retinopathy from small dataset",
  year: 2019,
  container: "Medical Image Analysis",
  volume: "12",
  issue: "3",
  page: "100-110",
  doi: "10.1000/xyz",
};

describe("reference formatting", () => {
  it("splits names, keeping family-name particles", () => {
    expect(splitName("Misgina Tsighe Hagos")).toEqual({ given: "Misgina Tsighe", family: "Hagos" });
    expect(splitName("Hagos, M. T.")).toEqual({ family: "Hagos", given: "M. T." });
    expect(splitName("Ludwig van Beethoven")).toEqual({ given: "Ludwig", family: "van Beethoven" });
    expect(splitName("Plato")).toEqual({ family: "Plato", given: "" });
  });

  it("formats Vancouver", () => {
    expect(formatReference(ref, "vancouver")).toBe(
      "Hagos MT, Kant S. Transfer learning based detection of diabetic retinopathy from small dataset. Medical Image Analysis. 2019;12(3):100-110. doi:10.1000/xyz",
    );
  });

  it("formats APA with initials, ampersand and DOI link", () => {
    expect(formatReference(ref, "apa")).toBe(
      "Hagos, M. T., & Kant, S. (2019). Transfer learning based detection of diabetic retinopathy from small dataset. <i>Medical Image Analysis</i>, <i>12</i>(3), 100-110. https://doi.org/10.1000/xyz",
    );
  });

  it("formats IEEE without a list number", () => {
    const s = formatReference(ref, "ieee");
    expect(s.startsWith("M. T. Hagos and S. Kant, “Transfer")).toBe(true);
    expect(s).toContain("vol. 12, no. 3, pp. 100-110, 2019, doi: 10.1000/xyz.");
  });

  it("formats every style without a DOI or authors", () => {
    const bare: RefData = { authors: [], title: "Untitled report" };
    for (const style of ["apa", "ieee", "modern-language-association", "chicago-author-date", "harvard-cite-them-right", "vancouver", "bibtex"])
      expect(formatReference(bare, style)).toContain("Untitled report");
    expect(formatReference(bare, "apa")).toContain("(n.d.)");
  });

  it("writes valid BibTeX", () => {
    const b = formatReference(ref, "bibtex");
    expect(b.startsWith("@article{Hagos2019,")).toBe(true);
    expect(b).toContain("author = {Hagos, Misgina Tsighe and Kant, Shri}");
    expect(b).toContain("pages = {100--110}");
  });

  it("reads CSL-JSON from the DOI registry", () => {
    const r = fromCslJson({
      title: "A title",
      author: [{ family: "Doe", given: "Jane" }, { literal: "WHO Consortium" }],
      issued: { "date-parts": [[2021, 5]] },
      "container-title": ["Journal X"],
      volume: 4,
      DOI: "10.1/abc",
    });
    expect(r).toMatchObject({
      title: "A title",
      authors: [
        { family: "Doe", given: "Jane" },
        { family: "WHO Consortium", given: "" },
      ],
      year: 2021,
      container: "Journal X",
      volume: "4",
      doi: "10.1/abc",
    });
    expect(fromCslJson({})).toBeNull();
  });
});

describe("passages", () => {
  it("splits a page with no line breaks into bounded passages", () => {
    const page = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} explains one more part of the method in detail.`).join(" ");
    const ps = toPassages([page]);
    expect(ps.length).toBeGreaterThan(2);
    for (const p of ps) expect(p.text.length).toBeLessThanOrEqual(1800);
    expect(ps.map((p) => p.text).join(" ").replace(/\s+/g, " ")).toBe(page);
  });
});
