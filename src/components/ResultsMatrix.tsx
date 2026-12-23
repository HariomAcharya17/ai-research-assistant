"use client";

import { ExternalLink, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { paperName } from "@/lib/client/deep";
import type { Project } from "@/lib/client/store";
import { benchmarks, comparable } from "@/lib/deep";
import { Badge, Button, Callout, Card, cn } from "./ui";

const ROWS = 25;

/** Every value copied from the papers' tables, grouped by dataset and measure. */
export function ResultsMatrix({ project, onOpen, onRun }: { project: Project; onOpen: (id: string) => void; onRun?: () => void }) {
  const a = project.deep;
  const groups = useMemo(() => benchmarks(a?.results ?? []).filter((b) => b.results.length > 1), [a?.results]);
  const [key, setKey] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const byId = useMemo(() => new Map(project.papers.map((p) => [p.id, p])), [project.papers]);
  const b = groups.find((g) => g.key === key) ?? groups[0];

  if (!a || !b)
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4 shadow-none">
        <div>
          <h3 className="flex items-center gap-2 font-serif text-[20px]">
            <Table2 className="size-4 text-accent" /> Model values, side by side
          </h3>
          <p className="mt-1 max-w-xl text-[13.5px] leading-relaxed text-muted">
            {a?.done
              ? "No results could be read from these papers' tables. This works for papers with a web version on arXiv or PubMed Central."
              : "Run the deep gap analysis to copy every result from the papers' tables and line up accuracy, error, F1, BLEU and other measures."}
          </p>
        </div>
        {onRun && <Button onClick={onRun}>Open deep gap analysis</Button>}
      </Card>
    );

  const rows = all ? b.results : b.results.slice(0, ROWS);
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 font-serif text-[20px]">
        <Table2 className="size-4 text-accent" /> Model values, side by side
      </h3>
      <p className="mb-3 max-w-3xl text-[13px] leading-relaxed text-muted">
        Each value was copied from the paper&apos;s own table by code. AI only labelled which dataset and measure a column shows, so open the table before you quote a number.
      </p>
      <select
        value={b.key}
        onChange={(e) => (setKey(e.target.value), setAll(false))}
        aria-label="Dataset and measure"
        className="h-9 w-full max-w-xl rounded-lg border border-border bg-surface px-3 text-[13.5px] outline-none focus:border-accent"
      >
        {groups.map((g) => (
          <option key={g.key} value={g.key}>
            {g.dataset}, {g.metric} ({g.results.length} values, {g.paperIds.length} paper{g.paperIds.length > 1 ? "s" : ""})
          </option>
        ))}
      </select>
      {!b.sameSplit && (
        <Callout tone="warn" className="mt-3">
          The split differs or is not stated for some rows, so do not rank across them. Compare only rows with the same split and training setup.
        </Callout>
      )}
      <div className="scroll-thin mt-3 overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full min-w-[680px] border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-border text-[12px] text-faint">
              {["Model", "Value", "Measure in the paper", "Split", "Source"].map((h) => (
                <th key={h} scope="col" className={cn("p-3 font-medium", h === "Value" && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = byId.get(r.paperId);
              const c = comparable(r);
              const converted = c.value !== r.value;
              return (
                <tr key={r.id} className="border-b border-border align-top last:border-0">
                  <td className="p-3">
                    {r.model} {r.own && <Badge tone="accent">Authors&apos; method</Badge>}
                    {r.setting && <span className="block text-[12px] text-muted">{r.setting}</span>}
                  </td>
                  <td className="whitespace-nowrap p-3 text-right font-medium tabular-nums">
                    {r.raw}
                    {converted && <span className="block text-[12px] font-normal text-muted">accuracy {c.value.toFixed(2)}</span>}
                  </td>
                  <td className="p-3 text-muted">{r.metric}</td>
                  <td className="p-3 text-muted">{r.split || <span className="text-warn">not stated</span>}</td>
                  <td className="p-3 text-[12.5px]">
                    {p && (
                      <button onClick={() => onOpen(p.id)} className="text-left text-accent hover:underline">
                        {paperName(p)}
                      </button>
                    )}
                    <a href={a.papers[r.paperId]?.url} target="_blank" rel="noreferrer" className="block text-muted hover:underline">
                      {r.table} <ExternalLink className="inline size-3" />
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {b.results.length > ROWS && !all && (
        <Button size="sm" className="mt-3" onClick={() => setAll(true)}>
          Show all {b.results.length}
        </Button>
      )}
    </section>
  );
}
