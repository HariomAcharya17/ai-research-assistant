import { describe, expect, it } from "vitest";
import { claimWarning, isSamePaper, notReported, overclaims, unsupportedNumbers, verifiedQuote } from "./evidence";

describe("number check", () => {
  it("accepts numbers that are in the source", () => {
    expect(unsupportedNumbers("Reached 94.5% on 1,200 scans", ["accuracy of 94.50% over 1200 scans"])).toEqual([]);
  });
  it("flags numbers that are not", () => {
    expect(unsupportedNumbers("Reached 95.4%", ["accuracy of 94.5%"])).toEqual(["95.4"]);
    expect(claimWarning("Used 500 patients", ["We enrolled 50 patients"])).toContain("500");
  });
  it("flags claims with no source", () => expect(claimWarning("It works", [])).toBeTruthy());
});

describe("overclaiming", () => {
  it("rejects 'only' and 'no' claims that the quote does not make", () => {
    expect(overclaims("Evaluation is limited to ImageNet", "We evaluate our method on the ImageNet 2012 dataset")).toBe(true);
    expect(overclaims("No runtime is reported", "Identity shortcuts add complexity to the model")).toBe(true);
  });
  it("allows them when the authors say it", () => {
    expect(overclaims("Data comes from one hospital only", "our data come from a single hospital")).toBe(false);
    expect(overclaims("Assumes identity mappings are near optimal", "if the optimal function is closer to an identity mapping")).toBe(false);
  });
});

describe("quote check", () => {
  const text = "We train on ImageNet with one million images. Later, we also test on a small set of medical scans.";
  it("keeps the longest real piece of a joined quote", () => {
    expect(verifiedQuote(text, "We train on ImageNet… we also test on a small set of medical scans.")).toBe("we also test on a small set of medical scans.");
  });
  it("treats special hyphens and spacing as equal", () => {
    expect(verifiedQuote("used in the large-scale image recognition setting", "in the large‑scale  image recognition setting")).toBeTruthy();
  });
  it("rejects invented and too-short quotes", () => {
    expect(verifiedQuote(text, "we test on ten thousand medical scans")).toBeNull();
    expect(verifiedQuote(text, "We train… medical scans")).toBeNull();
  });
});

describe("is this file the right paper", () => {
  const paper = { title: "Toward unique identifiers", authors: ["Norman Paskin"] };
  it("refuses an unrelated file", () => {
    expect(isSamePaper("Voxel-wise classification for porosity investigation of additive manufactured parts. Domenico Iuso, Jan Sijbers", paper)).toBe(false);
  });
  it("accepts the paper with broken words, and a retitled preprint by the same author", () => {
    expect(isSamePaper("Toward uni que iden- tifiers  N. PASKIN", paper)).toBe(true);
    expect(isSamePaper("Unique names for things. Norman Paskin", paper)).toBe(false);
    expect(isSamePaper("Unique identifiers for things. Norman Paskin", paper)).toBe(true);
  });
  it("needs a shared author when asked", () => {
    expect(isSamePaper("Toward unique identifiers. Jane Smith", paper, true)).toBe(false);
  });
});

describe("reporting checks", () => {
  it("finds a mention in any spelling before calling something missing", () => {
    expect(notReported("code", "Our code is at GitHub.")).toBe(false);
    expect(notReported("uncertainty", "accuracy of 91 ± 2")).toBe(false);
    expect(notReported("ethics", "Approved by the Institutional\nReview Board")).toBe(false);
    expect(notReported("code", "We measured the height of trees.")).toBe(true);
  });
});
