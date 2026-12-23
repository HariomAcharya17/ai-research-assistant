import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const answers = (...list: unknown[]) => {
  const queue = [...list];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(queue.shift()) } }] }))));
};
const call = async (name: "find" | "judge" | "plan" | "read", body: unknown) => {
  const { POST } = (await import(`./${name}/route.ts`)) as { POST: (r: Request) => Promise<Response> };
  const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

describe("deep analysis routes keep only what can be checked", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });
  afterEach(() => (vi.unstubAllEnvs(), vi.unstubAllGlobals()));

  const judgeBody = {
    title: "Gap", explanation: "Because", evidence: ["quote"], inside: [],
    outside: [{ paperId: "o1", title: "Newer paper", text: "We retrain both networks with the same recipe for three hundred epochs and compare them on ImageNet." }],
  };
  const verdict = { flaw: "none", status: "solved", answeredBy: "O1", why: "x" };

  it("calls a gap solved only when the quote is in the paper", async () => {
    answers({ ...verdict, quote: "We retrain both networks with the same recipe for three hundred epochs" });
    expect((await call("judge", judgeBody)).body.verdict).toMatchObject({ status: "solved", supported: true, answeredBy: { paperId: "o1" } });
    answers({ ...verdict, quote: "This paper solves the exact gap described above in every single respect" });
    const { verdict: v } = (await call("judge", judgeBody)).body;
    expect(v.status).toBe("open");
    expect(v.answeredBy).toBeUndefined();
  });

  it("rejects a gap whose reasoning is flawed", async () => {
    answers({ ...verdict, status: "open", answeredBy: "", quote: "", flaw: "wrong-reasoning" });
    expect((await call("judge", judgeBody)).body.verdict.supported).toBe(false);
  });

  it("drops gaps with unknown evidence or numbers that are not in it", async () => {
    const g = { kind: "contradiction", explanation: "Because", evidence: ["F1.1", "F2.1"], queries: ["search for this"] };
    answers({ gaps: [{ ...g, title: "Paper 1 reports 76.1" }, { ...g, title: "Paper 1 reports 99.9" }, { ...g, title: "No evidence", evidence: ["F9.9", "F8.8"] }] });
    const { body } = await call("find", {
      papers: [{ n: 1, title: "A" }, { n: 2, title: "B" }],
      evidence: [{ id: "F1.1", n: [1], text: "accuracy of 76.1" }, { id: "F2.1", n: [2], text: "other" }, { id: "F2.2", n: [2], text: "more" }],
    });
    expect(body.gaps.map((x: { title: string }) => x.title)).toEqual(["Paper 1 reports 76.1"]);
    expect(body.dropped).toBe(2);
  });

  it("drops a plan with an invented value to beat", async () => {
    const p = { experiment: "e", data: "d", ifTrue: "t", ifFalse: "f", risk: "r" };
    answers({ plans: [{ ...p, id: "[G1]", measure: "Beat 76.1 with p < 0.05" }, { ...p, id: "G2", measure: "Beat 88.8" }] });
    const gap = { title: "Gap", explanation: "Because", evidence: ["accuracy of 76.1"] };
    expect((await call("plan", { gaps: [{ ...gap, id: "G1" }, { ...gap, id: "G2" }] })).body.plans.map((x: { id: string }) => x.id)).toEqual(["G1"]);
  });

  it("keeps only word-for-word quotes when reading a paper", async () => {
    const text = "We train all networks from scratch for ninety epochs and we do not tune the learning rate of the baselines.";
    answers({ facts: [
      { type: "baselines", passage: "p1", id: "p1", quote: "we do not tune the learning rate of the baselines", text: "The baselines' learning rate was not tuned." },
      { type: "claim", passage: "p1", id: "p1", quote: "our method is the best one that has ever been made", text: "It is the best." },
    ] });
    const { status, body } = await call("read", { job: "text", title: "T", turn: 0, passages: [{ id: "p1", section: "Setup", text }] });
    expect(status).toBe(200);
    expect(body.facts).toHaveLength(1);
    expect(body.dropped).toBe(1);
  });
});
