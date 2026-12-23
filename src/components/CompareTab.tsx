"use client";

import { AlertTriangle, Columns3, RotateCw, ShieldCheck, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { authorLine } from "@/lib/cite";
import { comparePapers } from "@/lib/client/research";
import type { Project } from "@/lib/client/store";
import { COMPARE_DIMENSIONS, type Paper } from "@/lib/types";
import { ResultsMatrix } from "./ResultsMatrix";
import { AiOff, Badge, Button, Callout, Card, cn } from "./ui";

const MAX = 4;
const KINDS = {
  agreement: { name: "Agreement", tone: "good" },
  contradiction: { name: "Contradiction", tone: "bad" },
  complementary: { name: "Complementary", tone: "accent" },
} as const;

const short = (p?: Paper) => (p ? `${authorLine(p.authors, 1)} (${p.year ?? "n.d."})` : "Paper");

function Evidence({ items, byId, onOpen }: { items: { paperId: string; quote: string }[]; byId: Map<string, Paper>; onOpen: (id: string) => void }) {
  return items.map((e, i) => (
    <blockquote key={i} className="mt-2 border-l-2 border-good pl-3 font-serif text-[13.5px] italic leading-relaxed text-muted">
      “{e.quote}”
      <button onClick={() => onOpen(e.paperId)} className="ml-1 font-sans text-[12px] not-italic text-accent hover:underline">
        {short(byId.get(e.paperId))}
      </button>
    </blockquote>
  ));
}

export function CompareTab({
  project,
  ai,
  onOpen,
  onTab,
}: {
  project: Project;
  ai: boolean;
  onOpen: (id: string) => void;
  onTab?: (t: "papers" | "refs" | "draft" | "gaps") => void;
}) {
  const usable = useMemo(() => project.papers.filter((p) => p.abstract || project.fulltext[p.id]), [project.papers, project.fulltext]);
  const byId = useMemo(() => new Map(project.papers.map((p) => [p.id, p])), [project.papers]);
  const result = project.comparison;
  const [picked, setPicked] = useState<string[]>(() => result?.papers.map((p) => p.id) ?? usable.slice(0, 2).map((p) => p.id));
  const [picking, setPicking] = useState(!result);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!ai)
    return (
      <AiOff icon={<Columns3 className="size-5" />} title="Compare papers" what="See aims, methods, data and results of several papers side by side, with checked quotes." onTab={onTab} />
    );

  const run = async () => {
    setError(null);
    setPhase("Starting…");
    try {
      await comparePapers(project.id, picked, setPhase);
      setPicking(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not compare the papers");
    } finally {
      setPhase(null);
    }
  };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX ? p : [...p, id]));

  return (
    <div className="space-y-6">
      {picking ? (
        <Card className="p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="font-serif text-[20px]">Choose papers to compare</h3>
              <p className="mt-1 text-[13.5px] text-muted" aria-live="polite">
                {phase ?? `${picked.length} of up to ${MAX} chosen. Open full texts are loaded automatically.`}
              </p>
            </div>
            <Button variant="primary" onClick={run} loading={phase !== null} disabled={picked.length < 2} icon={<Columns3 className="size-4" />}>
              Compare {picked.length} papers
            </Button>
          </div>
          <div className="scroll-thin mt-3 max-h-[340px] space-y-1 overflow-y-auto rounded-lg border border-border p-1.5">
            {usable.map((p) => {
              const on = picked.includes(p.id);
              return (
                <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-md px-2.5 py-2 transition", on ? "bg-accent-soft/50" : "hover:bg-surface-2")}>
                  <input type="checkbox" checked={on} disabled={phase !== null || (!on && picked.length >= MAX)} onChange={() => toggle(p.id)} className="mt-1 accent-[var(--accent)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] leading-snug">{p.title}</span>
                    <span className="text-[12px] text-muted">
                      {authorLine(p.authors, 2)} · {p.year ?? "n.d."}
                    </span>
                  </span>
                  <Badge tone={project.fulltext[p.id] ? "good" : "neutral"}>{project.fulltext[p.id] ? "Full text" : "Abstract"}</Badge>
                </label>
              );
            })}
          </div>
          {error && (
            <Callout tone="bad" icon={<AlertTriangle />} className="mt-3">
              {error}
            </Callout>
          )}
        </Card>
      ) : (
        <div className="flex justify-end">
          <Button size="sm" icon={<RotateCw className="size-3.5" />} onClick={() => setPicking(true)}>
            Change papers
          </Button>
        </div>
      )}

      {result && (
        <>
          <section>
            <h3 className="mb-1 flex items-center gap-2 font-serif text-[20px]">
              <ShieldCheck className="size-4 text-good" /> Side by side
            </h3>
            <p className="mb-3 text-[12.5px] text-muted">
              Every entry rests on a quote matched word for word against that paper.
              {result.dropped > 0 && ` ${result.dropped} unverifiable item${result.dropped > 1 ? "s were" : " was"} removed.`}
            </p>
            <div className="scroll-thin overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full border-collapse text-left text-[13.5px]" style={{ minWidth: 130 + result.papers.length * 230 }}>
                <thead>
                  <tr className="border-b border-border align-top">
                    <th scope="col" className="w-[120px] p-3 text-[12px] font-medium text-faint">
                      Paper
                    </th>
                    {result.papers.map((c) => {
                      const p = byId.get(c.id);
                      return (
                        <th key={c.id} scope="col" className="p-3 font-normal">
                          <button onClick={() => onOpen(c.id)} className="text-left font-serif text-[15px] leading-snug hover:underline">
                            {p?.title ?? c.id}
                          </button>
                          <span className="mt-1 block text-[12px] text-muted">
                            {short(p)} · {c.basis === "fulltext" ? "full text" : "abstract only"}
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_DIMENSIONS.map((d) => (
                    <tr key={d.id} className="border-b border-border align-top last:border-0">
                      <th scope="row" className="p-3 text-[12.5px] font-medium text-muted">
                        {d.name}
                      </th>
                      {result.papers.map((c) => {
                        const f = c.facts[d.id];
                        return (
                          <td key={c.id} className="p-3 leading-relaxed">
                            {f ? (
                              <>
                                {f.verbatim ? (
                                  <span className="font-serif text-[14px] italic">“{f.quote}”</span>
                                ) : (
                                  <>
                                    {f.text}
                                    <details className="mt-1 text-[12.5px] text-muted">
                                      <summary className="cursor-pointer text-accent">Quote</summary>
                                      <span className="font-serif text-[13.5px] italic">“{f.quote}”</span>
                                    </details>
                                  </>
                                )}
                              </>
                            ) : (
                              <span className="italic text-faint">Not found in the text read</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="mb-1 font-serif text-[20px]">How they relate</h3>
            <p className="mb-3 text-[12.5px] text-muted">The quotes are checked. The reading of how they relate is AI analysis, so judge it yourself.</p>
            {result.relations.length === 0 ? (
              <Callout>No agreement or contradiction could be backed by quotes from two papers.</Callout>
            ) : (
              <div className="grid gap-2.5 lg:grid-cols-2">
                {result.relations.map((r, i) => (
                  <Card key={i} className="p-3.5 shadow-none">
                    <Badge tone={KINDS[r.kind].tone}>{KINDS[r.kind].name}</Badge>
                    <p className="mt-1.5 text-[14px] font-medium leading-snug">{r.point}</p>
                    <Evidence items={r.evidence} byId={byId} onOpen={onOpen} />
                  </Card>
                ))}
              </div>
            )}
          </section>

          {result.questions.length > 0 && (
            <section>
              <h3 className="mb-1 flex items-center gap-2 font-serif text-[20px]">
                <Sparkles className="size-4 text-ai" /> Possible research gaps
              </h3>
              <p className="mb-3 text-[12.5px] text-muted">
                Questions raised by AI from these papers. They may already be answered elsewhere, so search the literature before you build on one.
              </p>
              <div className="space-y-2.5">
                {result.questions.map((g, i) => (
                  <Card key={i} className="border-ai/25 bg-ai-soft/30 p-3.5 shadow-none">
                    <p className="text-[14px] font-medium leading-snug">{g.question}</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{g.reasoning}</p>
                    <Evidence items={g.evidence} byId={byId} onOpen={onOpen} />
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      <div className="border-t border-border pt-8">
        <ResultsMatrix project={project} onOpen={onOpen} onRun={() => onTab?.("gaps")} />
      </div>
    </div>
  );
}
