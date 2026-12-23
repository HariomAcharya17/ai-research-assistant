import { describe, expect, it } from "vitest";
import { samePaper } from "./access";
import { checkPages, datePages, pageText, parseWikiCfp, readCiteScore, toCoreRows, toEvents } from "./venues";

const NOW = Date.UTC(2026, 11, 23);
const conf = (over: object) => ({
  title: "TEST",
  description: "Conference on Testing Things",
  sub: "SE",
  confs: [{ year: 2027, id: "test27", link: "https://test.org/2027", timezone: "AoE", date: "May 4-8, 2027", place: "Rome, Italy", timeline: [{ deadline: "2027-01-10 23:59:59" }], ...over }],
});

describe("conference list", () => {
  it("keeps upcoming events and drops finished ones", () => {
    expect(toEvents([conf({})], [], NOW)).toHaveLength(1);
    expect(toEvents([conf({ year: 2026, date: "May 4-8, 2026" })], [], NOW)).toHaveLength(0);
  });
  it("leaves unknown details empty instead of guessing", () => {
    const [e] = toEvents([conf({ date: "TBD", place: "TBD", timeline: [{ deadline: "TBD" }] })], [], NOW);
    expect(e.start).toBeUndefined();
    expect(e.place).toBeUndefined();
    expect(e.format).toBeUndefined();
    expect(e.deadlines).toEqual([]);
    expect(e.rank).toBeUndefined();
  });
  it("attaches the official rank with its edition", () => {
    const core = toCoreRows("77,Conference on Testing Things,TEST,ICORE2026,A,Yes,46,,\n");
    expect(toEvents([conf({})], core, NOW)[0].rank).toMatchObject({ value: "A", source: "ICORE2026" });
  });
  it("reads WikiCFP items and gives them no rank or deadline", () => {
    const item = (d: string) => `<item><title>NURS 2027 : Nursing Conference</title><link>http://www.wikicfp.com/cfp/servlet/event.showcfp?eventid=5&amp;copyownerid=1</link><description>Nursing Conference [Oslo, Norway] [${d}]</description></item>`;
    const [e, ...rest] = parseWikiCfp(`<rss><channel>${item("Mar 1, 2027 - Mar 3, 2027")}${item("Mar 1, 2024 - Mar 3, 2024")}</channel></rss>`, NOW);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ acronym: "NURS 2027", place: "Oslo, Norway", start: "2027-03-01", end: "2027-03-03", deadlines: [] });
    expect(e.rank).toBeUndefined();
  });
});

describe("official website check", () => {
  const [event] = toEvents([conf({})], [], NOW);
  it("confirms with a quote, or says it was not found", () => {
    const text = pageText("<script>May 4, 2027</script><h1>TEST 2027</h1><p>Rome, May 4<sup>th</sup>&ndash;8, 2027. A hybrid conference.</p>");
    const items = Object.fromEntries(checkPages(event, [{ url: "https://test.org", text }]).map((i) => [i.field, i.quote]));
    expect(items["Start date"]).toContain("May 4th");
    expect(items.Location).toContain("Rome");
    expect(items.Format).toContain("hybrid");
    expect(items["Paper deadline"]).toBeUndefined();
  });
  it("follows only same-site date pages", () => {
    const html = '<a href="/dates">Important Dates</a><a href="https://evil.example/cfp">Call for papers</a><a href="/about">About</a><a href="/cfp.pdf">CFP</a>';
    expect(datePages(html, "https://test.org/2027")).toEqual(["https://test.org/dates"]);
  });
});

describe("journal quartile", () => {
  const year = (y: string, status: string, pct: string) => ({
    "@year": y,
    "@status": status,
    citeScoreInformationList: [{ citeScoreInfo: [{ citeScore: "5.0", citeScoreSubjectRank: [{ subjectCode: "1702", percentile: pct }, { subjectCode: "1", percentile: "10" }] }] }],
  });
  it("uses the latest complete year and the best subject", () => {
    const r = readCiteScore({
      "subject-area": [{ "@code": "1702", $: "Artificial Intelligence" }],
      citeScoreYearInfoList: { citeScoreYearInfo: [year("2026", "In-Progress", "99"), year("2024", "Complete", "20"), year("2025", "Complete", "60")] },
    });
    expect(r).toMatchObject({ quartile: "Q2", percentile: 60, year: "2025", subject: "Artificial Intelligence" });
  });
  it("gives no quartile when Scopus has none", () => expect(readCiteScore({}).quartile).toBeUndefined());
});

describe("preprint matching", () => {
  it("needs the same title and a shared author", () => {
    const a = { title: "Deep Residual Learning for Image Recognition", authors: ["Kaiming He"] };
    expect(samePaper(a, { title: "Deep residual learning for image recognition", authors: ["He, Kaiming"] })).toBe(true);
    expect(samePaper(a, { ...a, authors: ["Jane Smith"] })).toBe(false);
    expect(samePaper(a, { title: "Deep Residual Learning for Speech Recognition", authors: ["Kaiming He"] })).toBe(false);
  });
});
