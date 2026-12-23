import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }));

describe("model team", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });
  afterEach(() => (vi.unstubAllEnvs(), vi.unstubAllGlobals()));
  const ask = async (role: "reader" | "finder" | "judge", avoid: string[] = []) => {
    const { askTeam } = await import("./team");
    return askTeam({ role, avoid, name: "x", schema: z.object({ ok: z.boolean() }), system: "", user: () => "" });
  };

  it("has a claim judged by another family than its writer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply('{"ok":true}')));
    expect((await ask("judge", ["openai"])).family).toBe("qwen");
    expect((await ask("judge", ["qwen"])).family).toBe("openai");
  });

  it("never lets the small model find or judge gaps", async () => {
    const { lineup } = await import("./team");
    for (const role of ["finder", "judge"] as const) expect(lineup(role, []).some((m) => m.id.endsWith("oss-20b"))).toBe(false);
  });

  it("waits for the strongest model instead of asking a weaker one to find gaps", async () => {
    const fetch = vi.fn(async () => new Response("", { status: 429, headers: { "retry-after": "20" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(ask("finder")).rejects.toMatchObject({ retryAfter: 20 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("says how long to wait when every model is busy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429, headers: { "retry-after": "7" } })));
    await expect(ask("finder")).rejects.toMatchObject({ status: 429, retryAfter: 7 });
  });

  it("shrinks a request the provider calls too large instead of waiting for ever", async () => {
    const sizes: number[] = [];
    const tooLarge = { error: { message: "Request too large for model on output tokens per minute (OTPM): Limit 1000, Requested 1052." } };
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => {
      sizes.push(JSON.parse(String(init.body)).max_completion_tokens);
      return sizes.length === 1 ? new Response(JSON.stringify(tooLarge), { status: 429 }) : reply('{"ok":true}');
    }));
    expect((await ask("judge", ["openai"])).family).toBe("qwen");
    expect(sizes[1]).toBeLessThan(sizes[0]);
  });

  it("does not put a request turned away by a busy model on the reader's count", async () => {
    vi.stubEnv("AI_REQUESTS_PER_10_MIN", "2");
    const { route } = await import("./http");
    const { AIError } = await import("./groq");
    const call = (fail: boolean) =>
      route(new Request("http://x", { method: "POST", body: "{}" }), z.object({}), async () => {
        if (fail) throw new AIError("busy", 429, 3);
        return {};
      }, { ai: true });
    for (let i = 0; i < 5; i++) await call(true);
    expect((await call(false)).status).toBe(200);
    expect((await call(false)).status).toBe(200);
    const last = await call(false);
    expect(last.status).toBe(429);
    expect((await last.json()).retryAfter).toBeGreaterThan(0);
  });
});
