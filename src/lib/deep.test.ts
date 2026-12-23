import { describe, expect, it } from "vitest";
import { benchmarks, comparable, findSignals, gapStatus, toResults, type DeepGap, type Result, type TableAxes } from "./deep";
import { newAnalysis, runDeep, type DeepAnalysis, type DeepPaper } from "./deep-run";
import { htmlPassages, parseTables, tableCells, type PaperTable } from "./tables";

const result = (r: Partial<Result>): Result => ({
  id: Math.random().toString(36), paperId: "a", tableId: "t1", table: "Table 1", model: "ResNet-50", dataset: "ImageNet", split: "validation",
  metric: "top-1 accuracy", raw: "76.1", value: 76.1, own: false, rowLabel: "", column: "", ...r,
});
const table = (over: Partial<PaperTable> = {}): PaperTable => ({
  id: "t1", label: "Table 1", caption: "Accuracy on the ImageNet validation set", head: [["Model", "top-1 acc.", "image / s"]],
  rows: [["Ours-B", "83.8", "1240"], ["Swin-B", "83.5", "1002"]], ...over,
});
const axes = (over: Partial<TableAxes> = {}): TableAxes =>
  ({ table: "t1", kind: "results", rows: "model", dataset: "ImageNet", split: "validation", metric: "top-1 acc.", own: ["Ours-B"],
    columns: [{ c: 2, role: "metric", dataset: "", split: "", metric: "top-1 acc." }], ...over }) as TableAxes;

describe("reading tables", () => {
  it("copies values with spreads, merged headings and group rows", () => {
    const [t] = parseTables(`<html><figure class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag">Table 2: </span>Results</figcaption>
      <table class="ltx_tabular"><tr><th rowspan="2">Model</th><th colspan="2">CIFAR-10</th></tr><tr><th>acc.</th><th>loss</th></tr>
      <tr><td>Net</td><td>95.1 ± 0.2</td><td>0.31</td></tr></table></figure></html>`);
    const cells = tableCells(t);
    expect(cells.map((c) => [c.rowLabel, c.column, c.value, c.spread])).toEqual([["Net", "CIFAR-10 / acc.", 95.1, 0.2], ["Net", "CIFAR-10 / loss", 0.31, undefined]]);
  });

  it("reads a heading broken over lines by a small table inside its cell", () => {
    const [t] = parseTables(`<figure class="ltx_table"><table class="ltx_tabular"><tr><td>model</td><td><table class="ltx_tabular"><tr><td>IN-1K</td></tr><tr><td>top-1 acc.</td></tr></table></td></tr>
      <tr><td>Net-T</td><td>82.1</td></tr><tr><td>Net-S</td><td>83.1</td></tr></table><figcaption>Table 1: Accuracy</figcaption></figure>`);
    expect(tableCells(t).map((c) => [c.rowLabel, c.column, c.value])).toEqual([["Net-T", "IN-1K top-1 acc.", 82.1], ["Net-S", "IN-1K top-1 acc.", 83.1]]);
  });

  it("never joins a raised digit to the number before it", () => {
    const [t] = parseTables(`<table-wrap><label>Table 1</label><table><tr><th>Model</th><th>acc.</th><th>size</th></tr>
      <tr><td>Net</td><td>81.3<sup>1</sup></td><td>224<sup>2</sup></td></tr><tr><td>Old</td><td>80.2</td><td>64</td></tr></table></table-wrap>`);
    expect(t.rows[0]).toEqual(["Net", "81.3^1", "224^2"]);
    expect(tableCells(t).map((c) => c.value)).not.toContain(81.31);
    expect(tableCells(t).map((c) => c.value)).not.toContain(2242);
  });

  it("keeps powers in the text of a web page", () => {
    const text = `We train for up to <math alttext="60\\times 10^{4}"><mn>60</mn></math> iterations with the same schedule for all of the models <cite class="ltx_cite">[<a href="#b">4</a>]</cite>.`;
    const [p] = htmlPassages(`<h2 class="ltx_title ltx_title_section">3 Training</h2><p class="ltx_p">${text}</p>`);
    expect(p.section).toBe("Training");
    expect(p.text).toContain("60× 10^4 iterations");
    expect(p.text).toContain("[4]");
  });
});

describe("number engine", () => {
  it("drops a column whose values cannot be the measure it was labelled with", () => {
    const wrong = axes({ columns: [{ c: 2, role: "metric", dataset: "", split: "", metric: "top-1 acc." }, { c: 3, role: "metric", dataset: "", split: "", metric: "top-1 acc." }] as TableAxes["columns"] });
    expect(toResults("a", [table()], [wrong], "").map((r) => r.raw)).toEqual(["83.8", "83.5"]);
  });

  it("keeps one class of two datasets apart", () => {
    const perClass = (id: string, dataset: string) =>
      toResults(id, [table({ caption: `AP (%) on ${dataset}`, head: [["Model", "bike"]], rows: [["Net", "79.0"], ["Old", "60.0"]] })], [axes({ dataset, split: "", metric: "AP", columns: [{ c: 2, role: "metric", dataset: "bike", split: "", metric: "AP" }] as TableAxes["columns"] })], "");
    expect(benchmarks([...perClass("a", "PASCAL VOC 2007"), ...perClass("b", "PASCAL VOC 2012")]).map((b) => b.paperIds.length)).toEqual([1, 1]);
  });

  it("believes a split only when the table names it", () => {
    const [r] = toResults("a", [table()], [axes({ split: "test" })], "We also report the test set in the appendix.");
    expect(r.split).toBe("");
    expect(toResults("a", [table()], [axes()], "")[0].split).toBe("validation");
  });

  it("turns error into accuracy by definition only, and keeps other measures apart", () => {
    expect(comparable({ metric: "top-1 err.", value: 24 })).toEqual({ measure: "accuracy", value: 76 });
    expect(comparable({ metric: "top-5 error", value: 4.5 }).measure).toBe("top-5 accuracy");
    expect(comparable({ metric: "top-5 localization error", value: 9 }).measure).not.toBe("top-5 accuracy");
    expect(comparable({ metric: "robust accuracy", value: 40 }).measure).not.toBe("accuracy");
  });

  it("does not claim that papers share no dataset when the name is only worded differently", () => {
    const two = [{ id: "a", name: "a", text: "We test on Imagenet and COCO. github.com", tables: [] }, { id: "b", name: "b", text: "We test on CIFAR-10 and ImageNet. github.com", tables: [] }];
    const rs = [result({ dataset: "Imagenet Classification" }), result({ paperId: "b", dataset: "CIFAR-10" })];
    expect(findSignals(two, rs).some((s) => s.type === "no-shared-benchmark")).toBe(false);
    const apart = [{ ...two[0], text: "COCO only. github.com" }, { ...two[1], text: "CIFAR-10 only. github.com" }];
    expect(findSignals(apart, [result({ dataset: "COCO" }), rs[1]]).some((s) => s.type === "no-shared-benchmark")).toBe(true);
  });

  it("does not call a benchmark comparable when the split is missing", () => {
    expect(benchmarks([result({}), result({ split: "" })])[0].sameSplit).toBe(false);
    expect(benchmarks([result({}), result({ split: "val" })])[0].sameSplit).toBe(true);
  });

  const papers = ["a", "b"].map((id) => ({ id, name: id, text: "ImageNet code is available at github.com", tables: [] }));
  const conflicts = (rs: Result[]) => findSignals(papers, rs).filter((s) => s.type === "conflict");
  it("reports the same model with different values, but not the same value written two ways", () => {
    expect(conflicts([result({}), result({ paperId: "b", raw: "79.8", value: 79.8 })])).toHaveLength(1);
    expect(conflicts([result({}), result({ paperId: "b", metric: "top-1 error", raw: "23.9", value: 23.9 })])).toHaveLength(0);
    expect(conflicts([result({}), result({ paperId: "b", raw: "0.761", value: 0.761 })])).toHaveLength(0);
    expect(conflicts([result({}), result({ paperId: "b", split: "test", raw: "79.8", value: 79.8 })])).toHaveLength(0);
  });
});

describe("running the analysis", () => {
  const papers: DeepPaper[] = ["a", "b"].map((id) => ({ id, name: id, title: `Paper ${id}`, authors: [], abstract: "An abstract about ImageNet." }));
  const server = (calls: string[], failOnce?: string) => async <T,>(path: string, body: unknown): Promise<T> => {
    calls.push(path);
    if (path === failOnce) {
      failOnce = undefined;
      throw new Error("daily limit");
    }
    const b = body as { gaps?: { id: string }[]; job?: string; avoid?: string[] };
    const family = b.avoid?.includes("openai") ? "qwen" : "openai";
    const answers: Record<string, unknown> = {
      "/api/deep/tables": { tables: [] },
      "/api/deep/read": { facts: [{ type: "claim", quote: "q", text: "t", section: "Abstract" }, { type: "open", quote: "r", text: "t", section: "Abstract" }], dropped: 0, model: "m" },
      "/api/deep/find": { gaps: family === "openai" ? [{ kind: "overclaim", title: "Gap", explanation: "Paper 1 differs", evidence: ["F1.1", "F2.1"], queries: ["find it"] }] : [{ kind: "overclaim", title: "Same gap reworded", explanation: "Why", evidence: ["F1.1", "F2.1"], queries: ["find it"] }], dropped: 0, model: family, family },
      "/api/deep/hunt": { papers: [], sources: ["OpenAlex"], found: 0 },
      "/api/deep/judge": { verdict: { model: family, family, supported: true, status: "open", why: "" } },
      "/api/deep/plan": { plans: (b.gaps ?? []).map((g) => ({ id: g.id, experiment: "e", data: "d", measure: "m", ifTrue: "t", ifFalse: "f", risk: "r" })), model: "m" },
    };
    return answers[path] as T;
  };
  const run = (start: DeepAnalysis, calls: string[], failOnce?: string) => {
    let saved = start;
    return runDeep(papers, start, { post: server(calls, failOnce), save: (a) => (saved = a), phase: () => {} }).then((a) => ({ a, saved }), () => ({ a: null, saved }));
  };

  it("keeps one gap when two finders report the same evidence, and has it judged twice", async () => {
    const { a } = await run(newAnalysis(papers), []);
    expect(a!.done).toBe(true);
    expect(a!.gaps).toHaveLength(1);
    expect(a!.gaps[0].verdicts).toHaveLength(2);
    expect(a!.gaps[0].plan).toBeDefined();
    expect(a!.gaps[0].explanation).toBe("a differs");
  });

  it("continues after a stop without repeating finished steps", async () => {
    const { a, saved } = await run(newAnalysis(papers), [], "/api/deep/judge");
    expect(a).toBeNull();
    const calls: string[] = [];
    const again = await run(saved, calls);
    expect(again.a!.done).toBe(true);
    expect(calls).toEqual(["/api/deep/judge", "/api/deep/judge", "/api/deep/plan"]);
  });

  it("never shows a gap as surviving when a reviewer rejected it", () => {
    const v = (supported: boolean, status: "open" | "solved" | "partly") => ({ model: "m", family: "f", supported, status, why: "" });
    const gap = (verdicts: DeepGap["verdicts"]) => gapStatus({ id: "G1", kind: "overclaim", title: "", explanation: "", evidence: [], queries: [], foundBy: "", family: "", outside: [], verdicts } as DeepGap);
    expect(gap([v(true, "open"), v(false, "open")])).toBe("unsupported");
    expect(gap([v(true, "open"), v(true, "open")])).toBe("open");
    expect(gap([v(true, "open")])).toBe("waiting");
  });
});
