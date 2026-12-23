"use client";

import { AlertTriangle, ArrowRight, Check, ExternalLink, FlaskConical, Microscope, RotateCw, ShieldQuestion, Sigma, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { authorLine } from "@/lib/cite";
import { deepAnalysis, paperName } from "@/lib/client/deep";
import type { Project } from "@/lib/client/store";
import { gapStatus, type DeepGap, type Signal } from "@/lib/deep";
import type { DeepAnalysis, DeepEvidence } from "@/lib/deep-run";
import type { Paper } from "@/lib/types";
import { Badge, Button, Callout, Card, cn, Spinner } from "./ui";

const MAX = 6;
const KIND: Record<string, string> = {
  contradiction: "Conflicting evidence",
  "untested-condition": "Untested condition",
  "missing-comparison": "Missing comparison",
  "hidden-assumption": "Hidden assumption",
  overclaim: "Claim beyond the evidence",
  "data-problem": "Data problem",
  "real-world": "Real-world mismatch",
};

const model = (id: string) => id.split("/").at(-1);

function EvidenceItem({ e, byId, onOpen }: { e: DeepEvidence; byId: Map<string, Paper>; onOpen: (id: string) => void }) {
  return (
    <li className="border-l-2 border-good pl-3 text-[13.5px] leading-relaxed">
      {e.quote ? <span className="font-serif italic text-muted">“{e.quote}”</span> : <span className="text-muted">{e.text}</span>}
      <span className="ml-1.5 text-[12px] text-faint">
        {e.paperIds.map((id) => {
          const p = byId.get(id);
          return p ? (
            <button key={id} onClick={() => onOpen(id)} className="mr-1.5 text-accent hover:underline">
              {paperName(p)}
            </button>
          ) : null;
        })}
        {e.where}
      </span>
    </li>
  );
}

function GapCard({ g, a, byId, onOpen }: { g: DeepGap; a: DeepAnalysis; byId: Map<string, Paper>; onOpen: (id: string) => void }) {
  const status = gapStatus(g);
  const evidence = g.evidence.flatMap((id) => a.evidence.find((e) => e.id === id) ?? []);
  const answers = (g.verdicts ?? []).flatMap((v) => (v.answeredBy ? [v.answeredBy] : []));
  return (
    <Card className="p-4 shadow-none sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="accent">{KIND[g.kind] ?? g.kind}</Badge>
        {status === "open" && <Badge tone="good">No answer found</Badge>}
        {status === "partly" && <Badge tone="warn">Partly answered</Badge>}
        {status === "solved" && <Badge>Already answered</Badge>}
        {status === "waiting" && <Badge>Not checked yet</Badge>}
      </div>
      <h4 className="mt-2 font-serif text-[18px] leading-snug">{g.title}</h4>
      <p className="mt-1.5 text-[14px] leading-relaxed">{g.explanation}</p>

      <h5 className="mt-4 text-[11.5px] font-medium text-faint">Evidence, checked against the papers</h5>
      <ul className="mt-1.5 space-y-2">
        {evidence.map((e) => (
          <EvidenceItem key={e.id} e={e} byId={byId} onOpen={onOpen} />
        ))}
      </ul>

      {answers.length > 0 && (
        <>
          <h5 className="mt-4 text-[11.5px] font-medium text-faint">{status === "solved" ? "Who answered it" : "What part is answered"}</h5>
          <ul className="mt-1.5 space-y-2">
            {answers.map((x, i) => {
              const o = g.outside?.find((p) => p.id === x.paperId);
              const own = byId.get(x.paperId);
              return (
                <li key={i} className="border-l-2 border-warn pl-3 text-[13.5px] leading-relaxed text-muted">
                  <span className="font-serif italic">“{x.quote}”</span>{" "}
                  {x.kind === "outside" && o ? (
                    <a href={o.url} target="_blank" rel="noreferrer" className="text-[12.5px] text-accent hover:underline">
                      {o.title} ({o.year ?? "n.d."}) <ExternalLink className="inline size-3" />
                    </a>
                  ) : own ? (
                    <button onClick={() => onOpen(own.id)} className="text-[12.5px] text-accent hover:underline">
                      {paperName(own)}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {g.plan && (
        <div className="mt-4 rounded-lg bg-surface-2/60 p-3.5">
          <h5 className="flex items-center gap-1.5 text-[13px] font-medium">
            <FlaskConical className="size-3.5 text-ai" /> How to settle it <span className="font-normal text-faint">(AI proposal)</span>
          </h5>
          <dl className="mt-2 grid gap-x-6 gap-y-2.5 text-[13.5px] leading-relaxed sm:grid-cols-2">
            {[
              ["Experiment", g.plan.experiment],
              ["Data", g.plan.data],
              ["Measure", g.plan.measure],
              ["What could mislead you", g.plan.risk],
              ["If the gap is real (prediction)", g.plan.ifTrue],
              ["If it is not (prediction)", g.plan.ifFalse],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[11.5px] text-faint">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <details className="mt-3 text-[13px] text-muted">
        <summary className="cursor-pointer text-accent">How this was checked</summary>
        <ul className="mt-2 space-y-1.5 leading-relaxed">
          <li>Found by {model(g.foundBy)}.</li>
          {g.searched && (
            <li>
              Searched {g.searched.sources.join(", ")} for: {g.queries.map((q) => `“${q}”`).join("; ")}. {g.searched.found} papers came back; the closest{" "}
              {g.outside?.length ?? 0} were read by the reviewers (abstracts only).
            </li>
          )}
          {g.verdicts?.map((v, i) => (
            <li key={i}>
              Reviewer {i + 1} ({model(v.model)}): {v.why}
            </li>
          ))}
        </ul>
        {Boolean(g.outside?.length) && (
          <ul className="mt-2 space-y-1">
            {g.outside!.map((o) => (
              <li key={o.id}>
                <a href={o.url} target="_blank" rel="noreferrer" className="hover:underline">
                  {o.title} <span className="text-faint">({authorLine(o.authors, 1)}, {o.year ?? "n.d."}{o.cites ? ", cites a chosen paper" : ""})</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </details>
    </Card>
  );
}

function SignalList({ signals, byId, onOpen }: { signals: Signal[]; byId: Map<string, Paper>; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
      {signals.map((s) => (
        <li key={s.id} className="p-4">
          <p className="text-[14.5px] font-medium leading-snug">{s.title}</p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{s.detail}</p>
          <p className="mt-1.5 flex flex-wrap gap-x-3 text-[12px]">
            {s.paperIds.map((id) => {
              const p = byId.get(id);
              return p ? (
                <button key={id} onClick={() => onOpen(id)} className="text-accent hover:underline">
                  {paperName(p)}
                </button>
              ) : null;
            })}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function DeepGaps({ project, onOpen, onResults }: { project: Project; onOpen: (id: string) => void; onResults: () => void }) {
  const a = project.deep;
  const byId = useMemo(() => new Map(project.papers.map((p) => [p.id, p])), [project.papers]);
  const usable = useMemo(() => project.papers.filter((p) => p.abstract || project.fulltext[p.id]), [project.papers, project.fulltext]);
  // arXiv and PubMed Central publish tables that can be read exactly.
  const exact = (p: Paper) => Boolean(p.arxivId || p.pmcid || /arxiv/i.test(p.doi ?? ""));
  const [picked, setPicked] = useState<string[]>(() => a?.paperIds ?? [...usable].sort((x, y) => Number(exact(y)) - Number(exact(x))).slice(0, 4).map((p) => p.id));
  const [choosing, setChoosing] = useState(!a);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async (ids?: string[]) => {
    const c = (abort.current = new AbortController());
    setError(null);
    setPhase("Starting…");
    setChoosing(false);
    try {
      await deepAnalysis(project.id, ids, c.signal, setPhase);
    } catch (e) {
      if (!c.signal.aborted) setError(e instanceof Error ? e.message : "The analysis stopped. Your progress is saved.");
    } finally {
      if (abort.current === c) setPhase(null);
    }
  };

  const by = (s: string[]) => a?.gaps.filter((g) => s.includes(gapStatus(g))) ?? [];
  const alive = by(["open", "partly"]);
  const solved = by(["solved"]);
  const waiting = by(["waiting"]);
  const refuted = by(["unsupported"]);

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-serif text-[22px]">
            <Microscope className="size-5 text-accent" /> Deep gap analysis
          </h3>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-muted">
            Copies the numbers from each paper&apos;s tables, asks every paper the same review questions, and looks for loopholes. Then it searches for work that
            already closed each gap, and has other AI models try to prove it wrong. Takes about 5 to 15 minutes on free limits; keep this tab open.
          </p>
        </div>
        {a && !phase && !choosing && (
          <div className="flex gap-2">
            {!a.done && (
              <Button variant="primary" onClick={() => run()} icon={<ArrowRight className="size-4" />}>
                Continue
              </Button>
            )}
            <Button onClick={() => setChoosing(true)} icon={<RotateCw className="size-3.5" />}>
              New analysis
            </Button>
          </div>
        )}
      </div>

      {phase && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[13.5px]" aria-live="polite">
          <span className="flex min-w-0 items-center gap-2.5">
            <Spinner /> {phase}
          </span>
          <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()} icon={<Square className="size-3" />}>
            Stop
          </Button>
        </div>
      )}
      {error && (
        <Callout tone="bad" icon={<AlertTriangle />} className="mt-4">
          {error}
        </Callout>
      )}

      {choosing && !phase && (
        <Card className="mt-4 p-4 shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13.5px] text-muted">
              Choose 2 to {MAX} papers on the same problem. {picked.length} chosen.
            </p>
            <div className="flex gap-2">
              {a && (
                <Button variant="ghost" onClick={() => setChoosing(false)}>
                  Cancel
                </Button>
              )}
              <Button variant="primary" disabled={picked.length < 2} onClick={() => run(picked)} icon={<Microscope className="size-4" />}>
                Analyse {picked.length} papers
              </Button>
            </div>
          </div>
          {a && <p className="mt-2 text-[12.5px] text-warn">Starting a new analysis replaces the saved one.</p>}
          <div className="scroll-thin mt-3 max-h-[340px] space-y-1 overflow-y-auto rounded-lg border border-border p-1.5">
            {usable.map((p) => {
              const on = picked.includes(p.id);
              return (
                <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-md px-2.5 py-2 transition", on ? "bg-accent-soft/50" : "hover:bg-surface-2")}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && picked.length >= MAX}
                    onChange={() => setPicked((v) => (on ? v.filter((x) => x !== p.id) : [...v, p.id]))}
                    className="mt-1 accent-[var(--accent)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] leading-snug">{p.title}</span>
                    <span className="text-[12px] text-muted">
                      {authorLine(p.authors, 2)} · {p.year ?? "n.d."}
                    </span>
                  </span>
                  {exact(p) && <Badge tone="good">Tables likely</Badge>}
                </label>
              );
            })}
          </div>
        </Card>
      )}

      {a && !choosing && (
        <div className="mt-6 space-y-8">
          {a.fullIds.length < a.paperIds.length && (
            <Callout tone="warn">
              {a.paperIds.length - a.fullIds.length} of {a.paperIds.length} papers had only an abstract, so gaps about them are less certain. Upload their PDFs and run again for a full reading.
            </Callout>
          )}
          {(alive.length > 0 || a.done) && (
            <div>
              <h4 className="font-serif text-[20px]">Gaps that survived</h4>
              <p className="mb-3 mt-1 text-[13px] leading-relaxed text-muted">
                “No answer found” means none in the papers searched. It is not proof that nobody has done it. The quotes and values are checked; the reasoning is AI.
              </p>
              {alive.length ? (
                <div className="space-y-3">
                  {alive.map((g) => (
                    <GapCard key={g.id} g={g} a={a} byId={byId} onOpen={onOpen} />
                  ))}
                </div>
              ) : (
                <Callout>No gap survived the checks. Choose papers that are closer to each other, or add more full texts.</Callout>
              )}
            </div>
          )}
          {waiting.length > 0 && (
            <p className="text-[13.5px] text-muted">
              {waiting.length} possible gap{waiting.length > 1 ? "s are" : " is"} still being checked and will appear when a reviewer has tried to disprove {waiting.length > 1 ? "them" : "it"}.
            </p>
          )}
          {solved.length > 0 && (
            <div>
              <h4 className="flex items-center gap-2 font-serif text-[20px]">
                <Check className="size-4 text-good" /> Looked like gaps, but already answered
              </h4>
              <p className="mb-3 mt-1 text-[13px] text-muted">Don&apos;t spend time on these before you read the paper that answers them.</p>
              <div className="space-y-3">
                {solved.map((g) => (
                  <GapCard key={g.id} g={g} a={a} byId={byId} onOpen={onOpen} />
                ))}
              </div>
            </div>
          )}
          {a.signals.length > 0 && (
            <div>
              <h4 className="flex items-center gap-2 font-serif text-[20px]">
                <Sigma className="size-4 text-accent" /> Loopholes in the reporting
              </h4>
              <p className="mb-3 mt-1 text-[13px] text-muted">Found by code from the tables and text, without AI judgement.</p>
              <SignalList signals={a.signals} byId={byId} onOpen={onOpen} />
            </div>
          )}
          {refuted.length > 0 && (
            <details className="text-[13.5px] text-muted">
              <summary className="cursor-pointer text-accent">
                <X className="mr-1 inline size-3.5" />
                {refuted.length} rejected by a reviewer
              </summary>
              <ul className="mt-2 space-y-2">
                {refuted.map((g) => (
                  <li key={g.id}>
                    <span className="text-text">{g.title}</span>
                    <span className="block text-[13px]">{g.verdicts!.find((v) => !v.supported)!.why}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {a.results.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <ShieldQuestion className="size-4" /> {a.results.length} values were copied from the papers&apos; tables.
              <button onClick={onResults} className="font-medium text-accent hover:underline">
                See them side by side
              </button>
            </p>
          )}
          <p className="text-[12px] leading-relaxed text-faint">
            Models used: {a.models.map(model).join(", ") || "none yet"}. {a.dropped > 0 && `${a.dropped} AI statements were removed because a check failed.`}
          </p>
        </div>
      )}
    </section>
  );
}
