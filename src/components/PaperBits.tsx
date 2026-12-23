"use client";

import { BadgeCheck, ExternalLink, FileText, GraduationCap, Lock, Unlock } from "lucide-react";
import { scholarUrl } from "@/lib/cite";
import { SOURCE_NAMES, type Paper } from "@/lib/types";
import { Badge, cn } from "./ui";

export function RelevanceMeter({ paper, compact }: { paper: Paper; compact?: boolean }) {
  const r = paper.relevance;
  if (!r) return null;
  const color = r.level === "high" ? "bg-good" : r.level === "medium" ? "bg-warn" : "bg-border-strong";
  const label = r.level === "high" ? "High" : r.level === "medium" ? "Medium" : "Low";
  return (
    <div
      className={cn("flex items-center gap-2", compact ? "" : "min-w-[120px]")}
      title={
        r.method === "match"
          ? `${r.why} Match ${r.score}/100: 100 means the author or DOI matches exactly; with a title, how closely the title matches.`
          : r.method === "ai"
          ? `AI rubric score ${r.score}/100. 90+: same problem and method · 70+: same problem or same method on a close problem · 40+: shared sub-problem, technique or data · below 40: background.`
          : `Keyword match ${r.score}/100: how many important words this paper shares with your idea. The best match is 100.`
      }
    >
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${Math.max(4, r.score)}%` }} />
      </div>
      <span className="whitespace-nowrap text-[12px] tabular-nums text-muted">
        <span className={cn("font-semibold", r.level === "high" ? "text-good" : r.level === "medium" ? "text-warn" : "text-text")}>
          {label} match
        </span>{" "}
        · {r.score}
      </span>
    </div>
  );
}

export function SourceBadges({ paper }: { paper: Paper }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone="accent" className="max-w-[220px]" title={paper.publisher ? `Publisher: ${paper.publisher}` : paper.label}>
        <span className="truncate">{paper.label}</span>
      </Badge>
      {paper.isOpenAccess && (
        <Badge tone="good">
          <Unlock className="size-3" /> Open access
        </Badge>
      )}
      {!paper.isOpenAccess && (
        <Badge title="The search found no free copy. Open the paper to look for a legal one.">
          <Lock className="size-3" /> No open copy listed
        </Badge>
      )}
      {paper.indexing.scopus === true && (
        <Badge tone="good" title="Journal found in Scopus via the Elsevier Serial Title API">
          <BadgeCheck className="size-3" /> Scopus
        </Badge>
      )}
      {paper.indexing.scopus === false && (
        <Badge tone="warn" title="This journal's ISSN was not found in Scopus">
          Not in Scopus
        </Badge>
      )}
      {paper.indexing.doaj && (
        <Badge tone="neutral" title="Journal listed in the Directory of Open Access Journals (OpenAlex metadata)">
          <BadgeCheck className="size-3" /> DOAJ
        </Badge>
      )}
      {paper.isPreprint && (
        <Badge tone="warn" title="Not peer reviewed">
          Preprint
        </Badge>
      )}
      <span className="text-[11.5px] text-faint" title="Which databases returned this paper">
        found in {paper.foundVia.map((s) => SOURCE_NAMES[s]).join(" + ")}
      </span>
    </div>
  );
}

export function PaperLinks({ paper, className }: { paper: Paper; className?: string }) {
  const link = "inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] text-muted transition hover:bg-surface-2 hover:text-text";
  return (
    <div className={cn("flex flex-wrap items-center gap-0.5", className)}>
      {paper.doi && (
        <a className={link} href={`https://doi.org/${paper.doi}`} target="_blank" rel="noreferrer" title={paper.doi}>
          DOI <ExternalLink className="size-3" />
        </a>
      )}
      {paper.url && !paper.url.includes("doi.org") && (
        <a className={link} href={paper.url} target="_blank" rel="noreferrer">
          Publisher <ExternalLink className="size-3" />
        </a>
      )}
      {paper.pdfUrl && (
        <a className={link} href={paper.pdfUrl} target="_blank" rel="noreferrer">
          <FileText className="size-3" /> PDF
        </a>
      )}
      <a className={link} href={scholarUrl(paper)} target="_blank" rel="noreferrer" title="Search for this title on Google Scholar">
        <GraduationCap className="size-3.5" /> Scholar
      </a>
    </div>
  );
}
