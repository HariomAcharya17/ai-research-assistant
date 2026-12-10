import { describe, expect, it } from "vitest";
import { splitAuthors } from "@/lib/authors";
import { defaultProfiles, nameMatches, titleSimilarity } from "./lookup";

describe("author names", () => {
  it("matches the same person written different ways", () => {
    expect(nameMatches("Yann LeCun", "Yann LeCun")).toBe(true);
    expect(nameMatches("yann lecun", "Yann LeCun")).toBe(true);
    expect(nameMatches("Y. LeCun", "Yann LeCun")).toBe(true);
    expect(nameMatches("LeCun Yann", "Yann LeCun")).toBe(true);
    expect(nameMatches("Jose Garcia", "José García")).toBe(true);
    expect(nameMatches("G. E. Hinton", "Geoffrey E. Hinton")).toBe(true);
  });

  it("does not match a different person", () => {
    expect(nameMatches("Yann LeCun", "Yoshua Bengio")).toBe(false);
    expect(nameMatches("Hariom Acharya", "Hariom Yadav")).toBe(false);
    expect(nameMatches("A. Sharma", "Rahul Sharma")).toBe(false);
    expect(nameMatches("Wei Wang", "Wei Zhang")).toBe(false);
  });

  it("splits co-authors", () => {
    expect(splitAuthors("Yann LeCun; Yoshua Bengio")).toEqual(["Yann LeCun", "Yoshua Bengio"]);
    expect(splitAuthors("Yann LeCun, Yoshua Bengio and Geoffrey Hinton")).toEqual([
      "Yann LeCun",
      "Yoshua Bengio",
      "Geoffrey Hinton",
    ]);
    expect(splitAuthors("Hinton & Bengio")).toEqual(["Hinton", "Bengio"]);
    expect(splitAuthors("LeCun, Y.")).toEqual(["Y. LeCun"]);
    expect(splitAuthors("Sandra Anderson")).toEqual(["Sandra Anderson"]);
  });

  it("keeps namesakes elsewhere out of the default profiles", () => {
    const ps = [
      { id: "A1", name: "Wei Wang", works: 900, chosen: false, institutions: ["Tsinghua University"] },
      { id: "A2", name: "Wei Wang", works: 40, chosen: false, institutions: ["Tsinghua University", "MIT"] },
      { id: "A3", name: "Wei Wang", works: 600, chosen: false, institutions: ["UCLA"] },
    ];
    expect(defaultProfiles("Wei Wang", ps)).toEqual(["A1", "A2"]);
    expect(defaultProfiles("Wei Wang", [])).toEqual([]);
  });
});

describe("title matching", () => {
  it("scores titles by shared words", () => {
    const t = "Gradient-based learning applied to document recognition";
    expect(titleSimilarity(t, "Gradient-Based Learning Applied to Document Recognition")).toBe(1);
    expect(titleSimilarity(t, "Introduction to document analysis and recognition")).toBeLessThan(0.5);
  });
});
