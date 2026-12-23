"use client";

import { authorLine } from "@/lib/cite";
import { newAnalysis, runDeep, type DeepAnalysis } from "@/lib/deep-run";
import type { Paper } from "@/lib/types";
import { ApiError, post } from "./api";
import { confirmedPaper, prefetchFullTexts } from "./research";
import { useStore } from "./store";

const project = (id: string) => useStore.getState().projects.find((p) => p.id === id);

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(t), reject(new DOMException("Stopped", "AbortError")));
    const t = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), ms);
    signal.addEventListener("abort", stop, { once: true });
  });

export const paperName = (p: Pick<Paper, "authors" | "year">) => `${authorLine(p.authors, 1)} (${p.year ?? "n.d."})`;

/** Start a deep analysis, or carry on with the saved one when `paperIds` is left out. */
export async function deepAnalysis(projectId: string, paperIds: string[] | undefined, signal: AbortSignal, onPhase: (text: string) => void): Promise<DeepAnalysis> {
  const ids = paperIds ?? project(projectId)?.deep?.paperIds ?? [];
  const find = () => ids.flatMap((id) => project(projectId)?.papers.find((p) => p.id === id) ?? []);
  onPhase("Confirming that each link belongs to the right paper…");
  await Promise.all(find().map((p) => confirmedPaper(projectId, p)));
  await prefetchFullTexts(projectId, find(), (done, total) => onPhase(`Loading open full texts (${done}/${total})…`));
  const papers = find().map((p) => ({
    id: p.id,
    name: paperName(p),
    title: p.title.slice(0, 1000),
    authors: p.authors.slice(0, 100),
    year: p.year,
    doi: p.doi,
    arxivId: p.arxivId,
    pmcid: p.pmcid,
    abstract: p.abstract,
    passages: project(projectId)?.fulltext[p.id]?.passages,
  }));
  if (papers.length < 2) throw new Error("Pick at least two papers.");
  if (papers.some((p) => !p.passages?.length && !p.abstract)) throw new Error("One of the papers has no abstract or full text. Remove it or upload its PDF.");

  let phase = "";
  const say = (text: string) => onPhase((phase = text));
  /** Free limits reset within seconds, so short waits are sat out here. */
  const patient = async <T,>(path: string, body: unknown): Promise<T> => {
    let failures = 0;
    for (;;) {
      signal.throwIfAborted();
      try {
        return await post<T>(path, body, signal);
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        const wait = e.retryAfter ?? (e.status === 0 || e.status >= 500 ? 4 : undefined);
        if (wait === undefined || wait > 600) throw e;
        // Waiting for a limit is normal; other failures get three tries.
        if (e.status !== 429 && ++failures > 3) throw e;
        onPhase(e.status === 429 ? `${phase} Waiting ${wait} s for the free AI limit.` : `${phase} Trying again.`);
        await pause((wait + 1) * 1000, signal);
        onPhase(phase);
      }
    }
  };
  const saved = project(projectId)?.deep;
  const start = !paperIds && saved && !saved.done ? saved : newAnalysis(papers);
  return runDeep(papers, start, {
    post: patient,
    save: (deep) => useStore.getState().update(projectId, { deep }),
    phase: say,
  });
}
