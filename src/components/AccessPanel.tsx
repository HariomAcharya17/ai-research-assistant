"use client";

import { ExternalLink, Lock, Unlock } from "lucide-react";
import { useEffect, useState } from "react";
import { findAccess, needsLinkCheck } from "@/lib/client/research";
import type { AccessReport, OpenCopy, Paper } from "@/lib/types";
import { Callout, Spinner } from "./ui";

const VERSION: Record<OpenCopy["version"], string> = {
  published: "Published version",
  accepted: "Accepted manuscript",
  preprint: "Preprint (may differ from the published paper)",
  unknown: "Version not stated",
};

/** For papers with no open copy in the search results: looks for legal ones and says what was checked. */
export function AccessPanel({ projectId, paper, report }: { projectId: string; paper: Paper; report?: AccessReport }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A published paper with an arXiv link is checked too: some indexes link the wrong preprint.
  const needed = !report && (!paper.isOpenAccess || needsLinkCheck(paper));

  useEffect(() => {
    if (!needed) return;
    let off = false;
    findAccess(projectId, paper).catch(() => !off && setFailed(true));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, attempt, projectId, paper.id]);

  if (needed && failed)
    return (
      <Callout className="mt-3">
        Could not look for open copies right now.{" "}
        <button className="font-medium underline" onClick={() => (setFailed(false), setAttempt((n) => n + 1))}>
          Try again
        </button>
      </Callout>
    );
  if (needed)
    return (
      <p className="mt-3 flex items-center gap-2 text-[13px] text-muted">
        <Spinner className="size-3.5" /> Looking for a legal open copy…
      </p>
    );
  if (!report) return null;

  const publisher = paper.publisher ?? paper.venue ?? "the publisher";
  const mixedUp = report.wrongAbstract && (
    <Callout tone="warn" className="mt-3">
      The source database had mixed this record up with another paper. The wrong abstract was removed.
    </Callout>
  );
  if (!report.copies.length)
    return (
      <>
        {mixedUp}
        <Callout tone={report.status === "closed" ? "warn" : "neutral"} icon={<Lock />} className="mt-3">
          {report.status === "closed" ? (
            <>
              <b>Paywalled.</b> OpenAlex records this paper as closed access at {publisher}, and no legal open copy was found.
            </>
          ) : (
            <>
              <b>Access unconfirmed.</b> No legal open copy was found, and no source confirms whether it is free at {publisher}.
            </>
          )}{" "}
          {report.checked.length > 0 && <>Checked: {report.checked.join(", ")}. </>}
          Try your library, or ask the authors for a copy.
        </Callout>
      </>
    );
  return (
    <>
      {mixedUp}
      <div className="mt-3 rounded-lg border border-border p-3">
        <p className="flex items-center gap-1.5 text-[13px] font-medium">
          <Unlock className="size-3.5 text-good" /> Legal open copies
        </p>
        <ul className="mt-2 space-y-2">
          {report.copies.map((c) => (
            <li key={c.url} className="flex items-center justify-between gap-3 text-[13px]">
              <span className="min-w-0">
                <span className="block truncate" title={c.host}>
                  {c.host}
                </span>
                <span className="text-[12px] text-muted">
                  {VERSION[c.version]} · reported by {c.source}
                </span>
              </span>
              <a
                href={c.pdfUrl ?? c.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium transition hover:border-border-strong hover:bg-surface-2"
              >
                <ExternalLink className="size-3.5" /> {c.pdfUrl ? "PDF" : "Open"}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
