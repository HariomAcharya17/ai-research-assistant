"use client";

import { AlertTriangle, Quote, RotateCw, Scale, SearchX } from "lucide-react";
import { useState } from "react";
import { critiquePaper } from "@/lib/client/research";
import { CRITIQUE_ASPECTS, type Critique, type Paper } from "@/lib/types";
import { Badge, Button, Callout } from "./ui";

export function CritiqueSection({ projectId, paper, critique }: { projectId: string; paper: Paper; critique?: Critique }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await critiquePaper(projectId, paper);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not analyse this paper");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-8 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-serif text-[21px]">
          <Scale className="size-4 text-ai" /> Critical analysis
        </h3>
        {critique && (
          <div className="flex items-center gap-2">
            <Badge tone={critique.basis === "fulltext" ? "good" : "warn"}>{critique.basis === "fulltext" ? "From full text" : "From abstract only"}</Badge>
            <Button size="sm" variant="ghost" loading={busy} onClick={run} icon={<RotateCw className="size-3.5" />}>
              Redo
            </Button>
          </div>
        )}
      </div>

      {!critique && (
        <>
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
            Look for weak points: sample size, data bias, assumptions, generalisability, reproducibility and open questions. Points
            whose evidence can&apos;t be found in the paper are removed.
          </p>
          <Button className="mt-3" loading={busy} onClick={run} icon={<Scale className="size-4" />}>
            {busy ? "Reading and checking evidence…" : "Analyse weaknesses"}
          </Button>
        </>
      )}
      {error && (
        <Callout tone="bad" icon={<AlertTriangle />} className="mt-3">
          {error}
        </Callout>
      )}

      {critique && (
        <>
          {CRITIQUE_ASPECTS.map((a) => {
            const points = critique.points.filter((p) => p.aspect === a.id);
            return (
              <div key={a.id} className="mt-5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-faint">{a.name}</h4>
                {points.length === 0 ? (
                  <p className="mt-1.5 text-[13.5px] italic text-faint">No evidence-backed point found in the text read.</p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {points.map((p, i) => (
                      <li key={i} className="rounded-lg border border-border p-3.5">
                        <p className="text-[14px] font-medium leading-snug">{p.observation}</p>
                        {p.evidence.kind === "quoted" ? (
                          <blockquote className="mt-2 border-l-2 border-good pl-3 font-serif text-[14px] italic leading-relaxed text-muted">
                            <Quote className="mr-1 inline size-3 opacity-50" />“{p.evidence.quote}”
                            <span className="ml-1 font-sans text-[12px] not-italic text-faint">
                              {p.evidence.section}
                              {p.evidence.page ? `, page ${p.evidence.page}` : ""}
                            </span>
                          </blockquote>
                        ) : (
                          <p className="mt-2 flex gap-2 text-[13px] leading-relaxed text-muted">
                            <SearchX className="mt-0.5 size-3.5 shrink-0" />
                            <span>
                              Searched the whole loaded text and found none of: {p.evidence.terms.join(", ")}. It may still be in a table,
                              figure, appendix or website that was not read.
                            </span>
                          </p>
                        )}
                        <p className="mt-2 text-[13px] leading-relaxed text-muted">
                          <Badge tone="ai" className="mr-1.5">
                            AI reasoning
                          </Badge>
                          {p.reasoning}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          <p className="mt-5 text-[12px] leading-relaxed text-faint">
            Quotes were matched word for word against the paper, and a second AI check confirmed each one supports its point. The points and reasoning are still AI-generated, so check them before you rely on them.
            {critique.dropped > 0 && ` ${critique.dropped} point${critique.dropped > 1 ? "s" : ""} with unverifiable evidence removed.`}
          </p>
        </>
      )}
    </section>
  );
}
