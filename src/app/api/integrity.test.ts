import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as compare } from "./compare/route";
import { POST as critique } from "./critique/route";
import { POST as explain } from "./explain/route";
import { POST as gaps } from "./gaps/route";

/** Answers AI calls in order; the last answer repeats. */
const groqReturns = (...answers: unknown[]) => {
  let n = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answers[Math.min(n++, answers.length - 1)]) } }] }))),
  );
};
/** The second reading: which numbered statements it finds proven. */
const proven = (...ok: boolean[]) => ({ results: ok.map((p, i) => ({ n: i + 1, proven: p })) });
const req = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": Math.random().toString() } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("integrity checks on AI output", () => {
  it("gaps: keeps only quotes that really appear in the paper", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    groqReturns({
      stated: [
        { n: 1, limitation: "Single site", quote: "our data come from a single hospital in one country" },
        { n: 2, limitation: "Invented", quote: "this sentence does not exist in the paper at all" },
      ],
      suggested: [{ question: "Multi-site?", rationale: "r", buildsOn: [1, 9] }],
    });
    const res = await gaps(
      req({
        idea: "Federated learning across hospitals",
        papers: [
          { id: "a", title: "A", basis: "abstract", text: "Results are strong. However, our data come from a single hospital in one country." },
          { id: "b", title: "B", basis: "abstract", text: "We propose a new model and it works well." },
        ],
      }),
    );
    const body = await res.json();
    expect(body.gaps.stated).toHaveLength(1);
    expect(body.gaps.stated[0].paperId).toBe("a");
    expect(body.droppedUnverified).toBe(1);
    expect(body.gaps.suggested[0].buildsOn).toEqual(["a"]);
  });

  it("explain: drops references to passages that were not given", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    groqReturns({
      researchQuestion: { text: "Q", refs: ["p1", "p99"] },
      methods: [{ text: "M", refs: ["p2"] }],
      findings: [],
      limitations: [{ text: "Unsupported limitation", refs: ["p77"] }],
      contributions: [{ text: "Tested on 99 hospitals", refs: ["p2"] }],
      conclusions: [{ text: "No source", refs: [] }],
      inferred: [{ text: "May not suit rural clinics", reasoning: "r", refs: ["p2"] }],
    });
    const res = await explain(
      req({
        paper: { id: "x", title: "T", authors: [] },
        passages: [
          { id: "p1", section: "Introduction", text: "We ask whether federated learning helps small clinics." },
          { id: "p2", section: "Methods", text: "We trained a model across five hospitals." },
        ],
      }),
    );
    const { summary } = await res.json();
    expect(summary.basis).toBe("fulltext");
    expect(summary.researchQuestion.refs).toEqual(["p1"]);
    expect(summary.limitations).toEqual([]);
    // 99 is not in the cited passage, so the claim carries a warning.
    expect(summary.contributions[0].warning).toContain("99");
    expect(summary.conclusions).toEqual([]);
    expect(summary.inferred).toHaveLength(1);
  });

  it("critique: drops invented quotes and false claims that something is missing", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const point = (over: object) => ({ aspect: "sample", observation: "o", reasoning: "r", quote: "", notReported: "none", ...over });
    const output = {
      points: [
        point({ quote: "we trained the model on only twelve patients" }),
        point({ quote: "this sentence was made up by the model entirely" }),
        point({ quote: "for one full year at the clinic", observation: "Misread" }),
        point({ aspect: "reproducibility", notReported: "code" }),
        point({ aspect: "sample", notReported: "power" }),
        point({ aspect: "bias" }),
      ],
    };
    groqReturns(output, proven(true, false));
    const passages = [
      { id: "p1", section: "Methods", page: 3, text: "We trained the model on only twelve patients from one clinic. Data were collected for one full year at the clinic." },
      { id: "p2", section: "Appendix", text: "Source code is available from the authors." },
    ];
    const { critique: c } = await (await critique(req({ paper: { id: "x", title: "T", authors: [] }, passages }))).json();
    expect(c.points).toHaveLength(2);
    expect(c.points[0].evidence).toMatchObject({ kind: "quoted", passageId: "p1", page: 3 });
    // Shared code is mentioned in the appendix, so only the missing sample size justification stays.
    expect(c.points[1]).toMatchObject({ observation: "No sample size justification was found.", evidence: { kind: "absent" } });
    expect(c.dropped).toBe(4);

    // From an abstract alone, nothing can be called missing.
    groqReturns(output, proven(true, false));
    const r2 = await critique(req({ paper: { id: "x", title: "T", authors: [], abstract: passages[0].text } }));
    expect((await r2.json()).critique.points).toHaveLength(1);
  });

  it("compare: keeps facts and relations only with real quotes", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const none = { text: "", quote: "" };
    const row = { objective: none, method: none, data: none, results: none, limitations: none };
    const output = {
      papers: [
        { ...row, n: 1, results: { text: "Accuracy of 91%", quote: "the model reached 91% accuracy on the test set" }, data: { text: "Tested on 500 scans", quote: "accuracy on the test set." } },
        { ...row, n: 2, results: { text: "Strong", quote: "the model reached 91% accuracy on the test set" } },
      ],
      relations: [
        { kind: "agreement", point: "real", evidence: [{ n: 1, quote: "the model reached 91% accuracy" }, { n: 2, quote: "accuracy was high at every site" }] },
        { kind: "contradiction", point: "one-sided", evidence: [{ n: 1, quote: "the model reached 91% accuracy" }, { n: 2, quote: "accuracy collapsed in every test we ran" }] },
      ],
      questions: [
        { question: "Does it hold elsewhere?", reasoning: "r", evidence: [{ n: 2, quote: "accuracy was high at every site" }, { n: 7, quote: "accuracy was high at every site" }] },
        { question: "Unsupported?", reasoning: "r", evidence: [{ n: 1, quote: "nothing like this is in the paper" }] },
      ],
    };
    groqReturns(output, proven(true, true));
    const papers = [
      { id: "a", title: "A", basis: "abstract", text: "The model reached 91% accuracy on the test set." },
      { id: "b", title: "B", basis: "abstract", text: "Accuracy was high at every site we studied." },
    ];
    const { comparison } = await (await compare(req({ papers }))).json();
    expect(comparison.papers[0].facts.results.text).toBe("Accuracy of 91%");
    // Paper A's quote cannot support a fact about paper B.
    expect(comparison.papers[1].facts.results).toBeNull();
    expect(comparison.relations.map((r: { point: string }) => r.point)).toEqual(["real"]);
    // 500 is not in the quote, so the authors' words replace the AI wording.
    expect(comparison.papers[0].facts.data).toMatchObject({ verbatim: true, text: "accuracy on the test set." });
    expect(comparison.questions).toHaveLength(1);
    expect(comparison.questions[0].evidence).toEqual([{ paperId: "b", quote: "accuracy was high at every site" }]);

    // When the second reading does not accept the wording, the quote replaces it and the relation goes.
    groqReturns(output, proven(false, false));
    const strict = (await (await compare(req({ papers }))).json()).comparison;
    expect(strict.papers[0].facts.results).toMatchObject({ verbatim: true, text: "the model reached 91% accuracy on the test set" });
    expect(strict.relations).toEqual([]);
  });
});

describe("request validation messages", () => {
  it("names the field and the limit", async () => {
    const { z } = await import("zod");
    const { describeIssue } = await import("@/lib/server/http");
    const r = z.object({ idea: z.string().min(10) }).safeParse({ idea: "x" });
    expect(r.success).toBe(false);
    if (!r.success) expect(describeIssue(r.error.issues[0])).toBe("The research idea is too short: write at least 10 characters.");
    const r2 = z.object({ items: z.array(z.string()).max(2) }).safeParse({ items: ["a", "b", "c"] });
    if (!r2.success) expect(describeIssue(r2.error.issues[0])).toBe("The reference list has too many items (at most 2).");
  });
});
