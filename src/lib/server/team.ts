import "server-only";
import type { z } from "zod";
import { AIError, extractJSON, jsonSchemaFor } from "./groq";
import { getJSON } from "./sources";

// A team of free models from different makers. Each job goes to the model best suited to it,
// and a claim is always judged by a different family from the one that wrote it, because
// models from one maker tend to repeat each other's mistakes.

export type Role = "reader" | "finder" | "judge";

interface Model {
  provider: "groq" | "openrouter";
  id: string;
  /** Who trained it, e.g. "openai" or "z-ai". */
  family: string;
  /** Most output tokens the free plan always accepts in one request, when that is unusually low. */
  output?: number;
  /** Characters of input that fit the provider's free per-minute limit. */
  chars: number;
}

const GROQ: Record<"large" | "small" | "qwen", Model> = {
  large: { provider: "groq", id: "openai/gpt-oss-120b", family: "openai", chars: 12_500 },
  small: { provider: "groq", id: "openai/gpt-oss-20b", family: "openai", chars: 12_500 },
  qwen: { provider: "groq", id: "qwen/qwen3.8-27b", family: "qwen", chars: 12_500, output: 950 },
};

const URLS = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};
const keyFor = (p: Model["provider"]) => (p === "groq" ? process.env.GROQ_API_KEY : process.env.OPENROUTER_API_KEY);

/** Strongest first. Free models come and go, so this is matched against OpenRouter's live list. */
const PREFERRED = [/^z-ai\/glm-5/, /^nvidia\/nemotron-3-ultra/, /^prime-intellect\/intellect/, /^deepseek\//, /^moonshotai\//, /^qwen\//, /^particle-ai\//, /^nvidia\/nemotron-3\.5-super/, /^google\/gemma-4-31b/, /^mistralai\//, /^meta-llama\//];

let listed: { at: number; models: Model[] } | null = null;

async function openRouterModels(): Promise<Model[]> {
  if (!process.env.OPENROUTER_API_KEY) return [];
  if (listed && Date.now() - listed.at < 6 * 3_600_000) return listed.models;
  try {
    const { data } = await getJSON<{ data: { id: string; context_length?: number; supported_parameters?: string[] }[] }>("https://openrouter.ai/api/v1/models");
    const free = data.filter((m) => m.id.endsWith(":free") && !m.id.startsWith("~") && (m.context_length ?? 0) >= 100_000);
    const models = PREFERRED.flatMap((re) => free.filter((m) => re.test(m.id)).slice(0, 1)).map((m): Model => ({
      provider: "openrouter",
      id: m.id,
      family: m.id.split("/")[0],
      chars: 60_000,
    }));
    listed = { at: Date.now(), models: models.slice(0, 6) };
  } catch {
    listed ??= { at: 0, models: [] };
  }
  return listed.models;
}

/** The models that would be asked for a job, in order. Exported for tests. */
export function lineup(role: Role, open: Model[], avoid: string[] = [], turn = 0): Model[] {
  const readers = [GROQ.large, GROQ.qwen, GROQ.small];
  // Reading is many small jobs: spread over Groq, which keeps OpenRouter's few daily requests for thinking.
  // Finding and judging are few hard jobs: strongest first, and never the small model, even when that means waiting.
  const order =
    role === "reader"
      ? process.env.GROQ_API_KEY
        ? [...readers.slice(turn % 3), ...readers.slice(0, turn % 3)]
        : open
      : role === "finder"
        ? [...open, GROQ.large, GROQ.qwen]
        : [...(turn % 2 ? [GROQ.qwen, GROQ.large] : [GROQ.large, GROQ.qwen]), ...open.slice(1), ...open.slice(0, 1)];
  // Give up on the families to avoid one at a time, first one first, only when nothing else is left.
  for (let drop = 0; drop <= avoid.length; drop++) {
    const rest = order.filter((m) => !avoid.slice(drop).includes(m.family));
    if (rest.length) return rest;
  }
  return order;
}

/** Model or provider id mapped to the time it can be asked again. */
const resting = new Map<string, number>();
const restKey = (m: Model) => (m.provider === "openrouter" ? "openrouter" : m.id);

export interface TeamAnswer<T> {
  data: T;
  model: string;
  family: string;
}

export async function askTeam<T extends z.ZodType>(opts: {
  role: Role;
  /** Families that must not answer, such as the one whose claim is being judged. */
  avoid?: string[];
  turn?: number;
  name: string;
  schema: T;
  system: string;
  /** Builds the input for the size the chosen model accepts. */
  user: (chars: number) => string;
  maxTokens?: number;
}): Promise<TeamAnswer<z.infer<T>>> {
  if (!process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY) throw new AIError("AI features aren't switched on for this site yet.", 503);
  const models = lineup(opts.role, await openRouterModels(), opts.avoid, opts.turn).filter((m) => keyFor(m.provider));
  if (!models.length) throw new AIError("AI features aren't switched on for this site yet.", 503);
  const deadline = Date.now() + 100_000;
  const schemaJson = jsonSchemaFor(opts.schema);
  const waits: number[] = [];
  // Finding gaps needs the strongest model, so a short wait for it is better than a weaker answer.
  const worthWaiting = (model: Model, ms: number) => opts.role === "finder" && model === models[0] && ms < 90_000;
  let lastError = "no model answered";

  asking: for (const model of models) {
    const until = resting.get(restKey(model)) ?? 0;
    if (until > Date.now()) {
      waits.push(until - Date.now());
      if (worthWaiting(model, until - Date.now())) break;
      continue;
    }
    // Judging needs few words, so a model with a low output cap answers without hidden reasoning.
    const compact = opts.role === "judge" && model.output !== undefined;
    /** Share of the usual output and input size, lowered when the provider says the request is too large. */
    let room = { output: 1, input: 1 };
    const modes: ("schema" | "object")[] = ["schema", "object"];
    for (let mode = modes.shift(); mode; mode = modes.shift()) {
      const left = deadline - Date.now();
      if (left < 8_000) break;
      const oss = model.id.includes("gpt-oss");
      let res: Response;
      try {
        res = await fetch(URLS[model.provider], {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyFor(model.provider)}` },
          signal: AbortSignal.timeout(Math.min(left, 70_000)),
          body: JSON.stringify({
            model: model.id,
            temperature: 0.1,
            // Room for hidden reasoning; Groq counts this against its per-minute limit.
            [model.provider === "groq" ? "max_completion_tokens" : "max_tokens"]: Math.floor(room.output * (compact ? model.output! : (opts.maxTokens ?? 2000) + (model.provider === "groq" ? (opts.role === "reader" ? 1300 : 2200) : 6000))),
            messages: [
              {
                role: "system",
                content: opts.system + (mode === "object" ? `\n\nReply with one JSON object only, matching this JSON Schema:\n${JSON.stringify(schemaJson)}` : ""),
              },
              { role: "user", content: opts.user(Math.floor(room.input * (model.provider === "groq" && opts.role !== "reader" ? 10_500 : model.chars))) },
            ],
            response_format: mode === "schema" ? { type: "json_schema", json_schema: { name: opts.name, schema: schemaJson, strict: false } } : { type: "json_object" },
            ...(oss ? { reasoning_effort: opts.role === "reader" ? "low" : "medium", include_reasoning: false } : compact ? { reasoning_effort: "none" } : model.provider === "groq" ? { reasoning_format: "hidden" } : {}),
          }),
        });
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        break;
      }
      if (res.status === 429 || res.status === 413) {
        // "Too large" never succeeds by waiting: ask once more with a smaller request, then move on.
        const large = /too large[\s\S]*?Limit (\d+), Requested (\d+)/i.exec(await res.clone().text().catch(() => ""));
        if (large || res.status === 413) {
          lastError = `${model.id} request too large`;
          if (room.output < 1 || room.input < 1) break;
          const share = large ? Math.max(0.3, (0.85 * Number(large[1])) / Number(large[2])) : 0.6;
          room = /output tokens/i.test(large?.[0] ?? "") ? { output: share, input: 1 } : { output: share, input: share };
          modes.unshift(mode);
          continue;
        }
        const after = Number(res.headers.get("retry-after"));
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        // OpenRouter gives the reset as a time in milliseconds; Groq gives seconds to wait.
        const ms = after > 0 ? after * 1000 : reset > 1e12 ? reset - Date.now() : 45_000;
        resting.set(restKey(model), Date.now() + Math.max(ms, 1000));
        waits.push(ms);
        if (worthWaiting(model, ms)) break asking;
        break;
      }
      if (!res.ok) {
        lastError = `${model.id} ${res.status}`;
        console.warn("model refused:", model.id, res.status, (await res.text().catch(() => "")).slice(0, 200));
        // A bad key or missing permission will not fix itself within this request.
        if (res.status === 401 || res.status === 402 || res.status === 403) resting.set(restKey(model), Date.now() + 600_000);
        if (res.status === 400 || res.status === 422) continue;
        break;
      }
      try {
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const parsed = opts.schema.safeParse(extractJSON(body.choices?.[0]?.message?.content ?? ""));
        if (parsed.success) return { data: parsed.data, model: model.id.replace(/:free$/, ""), family: model.family };
        lastError = `${model.id} gave an answer in the wrong shape`;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }
  }
  if (waits.length) {
    const seconds = Math.ceil(Math.min(...waits) / 1000);
    throw new AIError(
      seconds > 600 ? "Today's free AI limit is used up. Your progress is saved: continue later." : `The free AI limit is busy. It resets in about ${seconds} seconds.`,
      429,
      seconds,
    );
  }
  console.error("AI team failed:", lastError);
  throw new AIError("The AI models could not answer this step. Try again.", 502);
}
