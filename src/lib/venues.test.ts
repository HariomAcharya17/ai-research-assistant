import { describe, expect, it } from "vitest";
import { findDate, guessAreas, listedFormat, matchCore, parseCsv, parseDeadline, parseEventDates, placeNames, quartile, type CoreRow } from "./venues";

describe("event dates", () => {
  it("reads the usual forms", () => {
    expect(parseEventDates("May 4-8, 2027")).toEqual({ start: "2027-05-04", end: "2027-05-08" });
    expect(parseEventDates("April 27 - May 1, 2027")).toEqual({ start: "2027-04-27", end: "2027-05-01" });
    expect(parseEventDates("December 30 - January 3, 2027")).toEqual({ start: "2026-12-30", end: "2027-01-03" });
    expect(parseEventDates("July 5, 2026")).toEqual({ start: "2026-07-05", end: "2026-07-05" });
  });
  it("refuses anything it cannot read with certainty", () => {
    for (const t of ["TBD", "December 6-9, 2027 (To be confirmed)", "February 30, 2027", "May 9-4, 2027", "December 8-10 (Sydney), December 9-11 (Paris), 2026"])
      expect(parseEventDates(t)).toBeNull();
  });
});

describe("deadlines", () => {
  it("converts listed timezones", () => {
    expect(parseDeadline("2027-01-15 23:59:59", "AoE")).toBe(Date.UTC(2027, 0, 16, 11, 59, 59));
    expect(parseDeadline("2027-01-15 12:00:00", "UTC+8")).toBe(Date.UTC(2027, 0, 15, 4));
  });
  it("refuses unknown dates and timezones", () => {
    expect(parseDeadline("TBD", "AoE")).toBeNull();
    expect(parseDeadline("2027-02-31 23:59:59", "AoE")).toBeNull();
    expect(parseDeadline("2027-01-15 23:59:59", "Mars")).toBeNull();
  });
});

describe("format", () => {
  it("reports only what the listing says", () => {
    expect(listedFormat("Virtual")).toBe("online");
    expect(listedFormat("Toronto, Canada & Virtual")).toBe("hybrid");
    expect(listedFormat("Seoul, South Korea")).toBeUndefined();
  });
});

describe("official CORE rank", () => {
  const row = (acronym: string, title: string, rank: string): CoreRow => ({ id: "1", source: "ICORE2026", acronym, title, rank });
  it("matches when acronym and name agree", () => {
    const r = row("AAMAS", "International Joint Conference on Autonomous Agents and Multiagent Systems (previously ICMAS)", "A");
    expect(matchCore("International Conference on Autonomous Agents and Multiagent Systems", "AAMAS", [r])).toBe(r);
  });
  it("never borrows the rank of a different event", () => {
    expect(matchCore("Web Information Systems and Applications", "WISA", [row("WISA", "International Workshop on Information Security Applications", "B")])).toBeUndefined();
    expect(matchCore("ACM Conference on Management of Data", "SIGMOD", [row("COMAD", "International Conference on Management of Data", "C")])).toBeUndefined();
    expect(matchCore("IFIP International Information Security Conference", "SEC", [row("SEC", "ACM/IEEE Symposium on Edge Computing", "B")])).toBeUndefined();
  });
  it("accepts a renamed event only when a second source gives the same rank", () => {
    const r = row("AAAI", "National Conference of the American Association for Artificial Intelligence", "A*");
    expect(matchCore("AAAI Conference on Artificial Intelligence", "AAAI", [r], "A*")).toBe(r);
    expect(matchCore("AAAI Conference on Artificial Intelligence", "AAAI", [r], "B")).toBeUndefined();
    expect(matchCore("AAAI Conference on Artificial Intelligence", "AAAI", [r])).toBeUndefined();
  });
});

describe("official website check", () => {
  it("finds a date in different spellings", () => {
    for (const t of ["Join us May 4-8, 2027 in Rome", "4-8 May 2027", "4th May 2027", "starts 2027-05-04"]) expect(findDate(t, "2027-05-04")).toBeTruthy();
  });
  it("ignores other years and other days", () => {
    expect(findDate("Last held May 4, 2026. See you in 2027!", "2027-05-04")).toBeUndefined();
    expect(findDate("May 14, 2027", "2027-05-04")).toBeUndefined();
    expect(findDate("May 4", "2027-05-04")).toBeUndefined();
  });
  it("looks for cities, not countries", () => {
    expect(placeNames("Montréal, Québec, Canada")).toEqual(["Montréal", "Québec"]);
    expect(placeNames("Barcelona, Spain")).toEqual(["Barcelona"]);
    expect(placeNames("Online")).toEqual([]);
  });
});

describe("helpers", () => {
  it("parses quoted CSV cells", () => {
    expect(parseCsv('1,"Ethics, AI, and ""Society""",AIES\r\n2,x,y\n')).toEqual([
      ["1", 'Ethics, AI, and "Society"', "AIES"],
      ["2", "x", "y"],
    ]);
  });
  it("bands percentiles", () => expect([99, 75, 74, 50, 49, 25, 24].map(quartile)).toEqual(["Q1", "Q1", "Q2", "Q2", "Q3", "Q3", "Q4"]));
  it("guesses fields from a project", () => expect(guessAreas("Detecting phishing websites with machine learning")).toEqual(["AI", "SC"]));
});
