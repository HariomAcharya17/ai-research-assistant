"use client";

import { ArrowRight, Info } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DOI_RE, splitAuthors } from "@/lib/authors";
import type { LookupQuery } from "@/lib/types";
import { Button } from "./ui";

const PUBLISHERS = ["IEEE", "Springer", "Elsevier", "ACM", "Wiley", "MDPI", "Taylor & Francis"];

const field =
  "h-10 w-full rounded-lg border border-border bg-surface px-3 text-[14.5px] outline-none placeholder:text-faint focus:border-accent";

export function LookupForm({ onSubmit }: { onSubmit: (q: LookupQuery) => void }) {
  const [authors, setAuthors] = useState("");
  const [title, setTitle] = useState("");
  const [publisher, setPublisher] = useState("");
  const [sort, setSort] = useState<LookupQuery["sort"]>("cited");

  const submit = () => {
    const names = splitAuthors(authors);
    const t = title.trim();
    const doi = DOI_RE.exec(t)?.[1];
    if (!names.length && !t) {
      toast.error("Enter an author name, a paper title or a DOI.");
      return;
    }
    onSubmit({
      authors: names,
      title: doi ? undefined : t || undefined,
      doi,
      publisher: publisher || undefined,
      // A title on its own is best sorted by how closely it matches.
      sort: !names.length && t && sort === "cited" ? "relevance" : sort,
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") submit();
  };

  return (
    <div className="space-y-3 p-4">
      <label className="block">
        <span className="mb-1 block text-[12.5px] font-medium text-muted">Author and co-authors</span>
        <input
          autoFocus
          value={authors}
          onChange={(e) => setAuthors(e.target.value)}
          onKeyDown={onKey}
          maxLength={600}
          placeholder="e.g. Yann LeCun; Yoshua Bengio"
          className={field}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-[12.5px] font-medium text-muted">
          Title, topic or DOI (optional with an author)
        </span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={onKey}
          maxLength={500}
          placeholder="e.g. Gradient-based learning applied to document recognition, or 10.1109/5.726791"
          className={field}
        />
      </label>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block sm:w-44">
          <span className="mb-1 block text-[12.5px] font-medium text-muted">Publisher</span>
          <select value={publisher} onChange={(e) => setPublisher(e.target.value)} className={field}>
            <option value="">Any publisher</option>
            {PUBLISHERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="block sm:w-40">
          <span className="mb-1 block text-[12.5px] font-medium text-muted">Order</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as LookupQuery["sort"])} className={field}>
            <option value="cited">Most cited</option>
            <option value="newest">Newest</option>
            <option value="relevance">Best match</option>
          </select>
        </label>
        <Button variant="primary" size="lg" onClick={submit} className="sm:ml-auto">
          Find papers <ArrowRight className="size-4" />
        </Button>
      </div>
      <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-faint">
        <Info className="mt-0.5 size-3 shrink-0" />
        Names are matched to author profiles, so you get that person&apos;s papers, not everyone with a similar name.
        With several names, only papers they wrote together are shown. Paywalled papers (IEEE, Springer, Elsevier…) are
        listed with their abstract and a link; the full text can be read when an open copy exists or you upload the PDF.
      </p>
    </div>
  );
}
