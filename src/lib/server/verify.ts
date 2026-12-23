import "server-only";
import { z } from "zod";
import { aiJSON } from "./groq";

const Out = z.object({ results: z.array(z.object({ n: z.number().int(), proven: z.boolean() })).max(40) });

/**
 * A second, separate reading: does the quoted text alone prove each statement?
 * A quote can be genuine and still not support what was written next to it.
 * Statements the check does not clearly pass count as not proven.
 */
export async function provenByQuotes(items: { statement: string; quotes: string[] }[]): Promise<boolean[]> {
  if (!items.length) return [];
  const out = await aiJSON({
    tier: "fast",
    name: "quote_check",
    schema: Out,
    maxTokens: 1800,
    effort: "low",
    system:
      "You check statements against quotes from research papers. For each numbered item, proven is true only if the quotes ALONE, " +
      "without outside knowledge, establish every part of the statement. A shorter paraphrase that keeps the meaning is proven. " +
      "It is false if the statement adds a fact, a cause, a scope word such as only, all, confined or limited, or a comparison " +
      "that the quotes do not state. If unsure, answer false. Return one result for every item.",
    user: items.map((it, i) => `[${i + 1}] Statement: ${it.statement}\n${it.quotes.map((q) => `Quote: "${q}"`).join("\n")}`).join("\n\n"),
  });
  return items.map((_, i) => out.results.find((r) => r.n === i + 1)?.proven === true);
}
