"use client";

import { AlertTriangle, BadgeCheck, CalendarDays, ExternalLink, Globe, MapPin, Search, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/client/api";
import { AREAS, guessAreas, type AreaId, type ConferenceEvent, type Deadline, type JournalInfo, type SiteCheck } from "@/lib/venues";
import { Badge, Button, Callout, Card, cn, Empty, Segmented, Spinner } from "./ui";

interface Listing {
  events: ConferenceEvent[];
  updatedAt: number;
  rankSource: string | null;
}

const DAY = 86_400_000;
const input = "h-9 rounded-lg border border-border bg-surface px-3 text-[13.5px] outline-none placeholder:text-faint focus:border-accent";
const link = "inline-flex items-center gap-1 text-[12.5px] font-medium text-accent hover:underline";
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const Unconfirmed = ({ what }: { what: string }) => <span className="text-warn">{what} unconfirmed: check the official website</span>;

function nextDeadline(e: ConferenceEvent, now: number): Deadline | undefined {
  return e.deadlines.filter((d) => d.kind === "Paper" && d.at > now).sort((a, b) => a.at - b.at)[0];
}

function SiteCheckView({ id }: { id: string }) {
  const [check, setCheck] = useState<SiteCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setCheck(await post<SiteCheck>("/api/venues/check", { id }));
    } catch (e) {
      setCheck({ pages: [], items: [], error: e instanceof Error ? e.message : "The check failed.", checkedAt: Date.now() });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" loading={busy} onClick={run} icon={<ShieldCheck className="size-3.5" />}>
        {check ? "Check again" : "Check official website"}
      </Button>
      {check && (
        <div className="mt-1 w-full rounded-lg bg-surface-2/60 p-3 text-[13px]" aria-live="polite">
          {check.error ? (
            <p className="text-warn">{check.error} Details stay unconfirmed: open the website yourself.</p>
          ) : (
            <ul className="space-y-2">
              {check.items.map((i) => (
                <li key={i.field}>
                  <span className={cn("font-medium", i.quote ? "text-good" : "text-warn")}>
                    {i.field}: {i.quote ? (i.field === "Format" ? "the website says" : "found on the website") : "not found on the pages read, so unconfirmed"}
                  </span>
                  {i.quote && (
                    <span className="block text-muted">
                      “{i.quote}”{" "}
                      <a href={i.page} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        source
                      </a>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function EventCard({ e, now, rankSource }: { e: ConferenceEvent; now: number; rankSource: string | null }) {
  const next = nextDeadline(e, now);
  const community = e.source.name === "WikiCFP";
  const papers = e.deadlines.filter((d) => d.kind === "Paper");
  const last = [...papers].sort((a, b) => b.at - a.at)[0];
  const left = next ? Math.floor((next.at - now) / DAY) : 0;
  const abstract = e.deadlines.find((d) => d.kind === "Abstract" && d.at > now);
  return (
    <article className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h3 className="font-serif text-[18.5px] leading-snug">
            {e.acronym}
            {!e.acronym.includes(String(e.year)) && ` ${e.year}`}
          </h3>
          <p className="text-[13.5px] text-muted">{e.name}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {e.rank ? (
            <a href={e.rank.url} target="_blank" rel="noreferrer">
              <Badge tone={/^(A\*|A|B|C)$/.test(e.rank.value) ? "accent" : "neutral"} title={`Official listing in ${e.rank.source}`}>
                <BadgeCheck className="size-3" /> {/^(A\*|A|B|C)$/.test(e.rank.value) ? `CORE ${e.rank.value}` : e.rank.value} · {e.rank.source}
              </Badge>
            </a>
          ) : (
            <Badge tone="warn" title="No certain match in the official CORE list">
              {community || !rankSource ? "Ranking unconfirmed" : `Ranking unconfirmed: no sure match in ${rankSource}`}
            </Badge>
          )}
          {community && <Badge tone="warn">User-submitted listing</Badge>}
        </div>
      </div>

      <dl className="mt-3 grid gap-x-6 gap-y-2 text-[13.5px] sm:grid-cols-2">
        <div>
          <dt className="text-[11.5px] text-faint">Dates</dt>
          <dd>{e.start && e.end ? (e.start === e.end ? day(e.start) : `${day(e.start)} to ${day(e.end)}`) : e.dateText && !/^tb[da]$/i.test(e.dateText) ? `${e.dateText} (as listed)` : <Unconfirmed what="Dates" />}</dd>
        </div>
        <div>
          <dt className="text-[11.5px] text-faint">Paper deadline</dt>
          <dd>
            {next ? (
              <>
                <span className="font-medium">{day(next.text.slice(0, 10))}</span>, {next.text.slice(11) || "23:59"} {next.timezone}{" "}
                <span className={left <= 14 ? "font-medium text-bad" : "text-muted"}>({left < 1 ? "less than a day left" : `${left} day${left === 1 ? "" : "s"} left`})</span>
                {next.note && <span className="block text-[12.5px] text-muted">{next.note}</span>}
                {abstract && <span className="block text-[12.5px] text-muted">Abstract: {day(abstract.text.slice(0, 10))}</span>}
              </>
            ) : last ? (
              <span className="text-muted">Closed on {day(last.text.slice(0, 10))}</span>
            ) : (
              <Unconfirmed what="Deadline" />
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11.5px] text-faint">Location</dt>
          <dd className="flex items-start gap-1.5">
            {e.place ? (
              <>
                <MapPin className="mt-1 size-3.5 shrink-0 text-muted" /> {e.place}
              </>
            ) : (
              <Unconfirmed what="Location" />
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11.5px] text-faint">Format</dt>
          <dd>{e.format ? (e.format === "online" ? "Online" : "Hybrid") : <Unconfirmed what="Format" />}</dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a href={e.website} target="_blank" rel="noreferrer" className={link}>
          <Globe className="size-3.5" /> {community ? "Listing and official link" : "Official website"}
        </a>
        <a href={e.source.url} target="_blank" rel="noreferrer" className="text-[12px] text-faint hover:underline">
          Source: {e.source.name}
        </a>
        {!community && <SiteCheckView id={e.id} />}
      </div>
    </article>
  );
}

function Conferences({ about }: { about?: string }) {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [areas, setAreas] = useState<AreaId[]>(() => guessAreas(about ?? ""));
  const [q, setQ] = useState("");
  const [rank, setRank] = useState("all");
  const [openOnly, setOpenOnly] = useState(true);
  const [limit, setLimit] = useState(20);
  const [more, setMore] = useState<{ topic: string; events: ConferenceEvent[]; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let off = false;
    fetch("/api/venues")
      .then(async (r) => {
        const j = (await r.json()) as Listing & { error?: string };
        if (!r.ok) throw new Error(j.error);
        if (!off) setData(j);
      })
      .catch((e: Error) => !off && setError(e.message || "The conference list could not be loaded."));
    return () => {
      off = true;
    };
  }, [attempt]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const far = Number.MAX_SAFE_INTEGER;
    const when = (e: ConferenceEvent) => nextDeadline(e, now)?.at ?? far;
    return (data?.events ?? [])
      .filter(
        (e) =>
          // A typed search looks at every field.
          (needle ? `${e.acronym} ${e.name} ${e.place ?? ""} ${e.area ? AREAS[e.area] : ""}`.toLowerCase().includes(needle) : !areas.length || (e.area && areas.includes(e.area))) &&
          (rank === "all" || e.rank?.value === rank) &&
          (!openOnly || when(e) < far),
      )
      .sort((a, b) => when(a) - when(b) || (a.start ?? "9").localeCompare(b.start ?? "9"));
  }, [data, q, areas, rank, openOnly, now]);

  const searchMore = async () => {
    const topic = q.trim();
    setBusy(true);
    try {
      const { events } = await post<{ events: ConferenceEvent[] }>("/api/venues/community", { topic });
      setMore({ topic, events });
    } catch (e) {
      setMore({ topic, events: [], error: e instanceof Error ? e.message : "WikiCFP did not answer." });
    } finally {
      setBusy(false);
    }
  };

  if (error)
    return (
      <Callout tone="bad" icon={<AlertTriangle />}>
        {error}{" "}
        <button className="font-medium underline" onClick={() => (setError(null), setAttempt((n) => n + 1))}>
          Try again
        </button>
      </Callout>
    );
  if (!data)
    return (
      <div className="flex items-center gap-2 py-10 text-[13.5px] text-muted">
        <Spinner /> Loading conferences and official rankings…
      </div>
    );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, topic or place" aria-label="Search conferences" className={cn(input, "w-full pl-8")} />
        </div>
        <select value={rank} onChange={(e) => setRank(e.target.value)} className={input} aria-label="CORE rank">
          <option value="all">Any CORE rank</option>
          {["A*", "A", "B", "C"].map((r) => (
            <option key={r} value={r}>
              CORE {r}
            </option>
          ))}
        </select>
        <label className={cn(input, "flex cursor-pointer items-center gap-2 text-muted")}>
          <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} className="accent-[var(--accent)]" />
          Deadline still open
        </label>
      </div>
      <div className="scroll-thin mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
        {(Object.keys(AREAS) as AreaId[]).map((a) => (
          <button
            key={a}
            aria-pressed={areas.includes(a)}
            onClick={() => setAreas((v) => (v.includes(a) ? v.filter((x) => x !== a) : [...v, a]))}
            className={cn(
              "whitespace-nowrap rounded-full border px-2.5 py-1 text-[12.5px] transition",
              areas.includes(a) ? "border-accent bg-accent-soft text-accent-text" : "border-border bg-surface text-muted hover:text-text",
            )}
          >
            {AREAS[a]}
          </button>
        ))}
      </div>
      <p className="mb-3 mt-2 text-[12.5px] leading-relaxed text-muted">
        {shown.length} events. Dates come from the open ccf-deadlines list, read {new Date(data.updatedAt).toLocaleString()}; ranks from{" "}
        {data.rankSource ? `the official ${data.rankSource} list` : "CORE, which is not answering right now"}. Dates can change, so confirm them on
        the official website before you plan. This list covers computing; for other fields, type a topic and search WikiCFP.
      </p>

      <div className="space-y-3">
        {shown.slice(0, limit).map((e) => (
          <EventCard key={e.id} e={e} now={now} rankSource={data.rankSource} />
        ))}
      </div>
      {shown.length > limit && (
        <Button className="mt-3" onClick={() => setLimit((n) => n + 20)}>
          Show more
        </Button>
      )}
      {!shown.length && (
        <Empty icon={<CalendarDays className="size-5" />} title="No events match">
          Clear a filter, turn off “Deadline still open”, or search WikiCFP below.
        </Empty>
      )}

      <Card className="mt-6 p-4 shadow-none">
        <p className="text-[13.5px] leading-relaxed text-muted">
          <b className="text-text">Other fields:</b> WikiCFP lists events in every subject. Anyone can post there and it includes low-quality
          events, so nothing from it is treated as confirmed.
        </p>
        <Button size="sm" className="mt-2.5" loading={busy} disabled={q.trim().length < 3} onClick={searchMore} icon={<Search className="size-3.5" />}>
          {q.trim().length < 3 ? "Type a topic above to search WikiCFP" : `Search WikiCFP for “${q.trim()}”`}
        </Button>
        {more && (
          <div className="mt-4 space-y-3">
            {more.error ? (
              <Callout tone="bad">{more.error}</Callout>
            ) : more.events.length ? (
              more.events.map((e) => <EventCard key={e.id} e={e} now={now} rankSource={data.rankSource} />)
            ) : (
              <p className="text-[13.5px] text-muted">WikiCFP lists no upcoming events for “{more.topic}”. Try one broader word.</p>
            )}
            <p className="text-[12px] text-faint">
              Listings from{" "}
              <a className="underline" href="http://www.wikicfp.com" target="_blank" rel="noreferrer">
                WikiCFP
              </a>
              , licensed CC BY-SA 3.0.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

function JournalCard({ j, since }: { j: JournalInfo; since: number }) {
  const s = j.scopus;
  return (
    <article className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <h3 className="font-serif text-[18.5px] leading-snug">{j.name}</h3>
          <p className="text-[13px] text-muted">
            {[j.publisher, j.issn && `ISSN ${j.issn}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {s?.quartile ? (
            <Badge tone="accent" title={`Percentile ${s.percentile} in ${s.subject ?? "its best subject"}, CiteScore ${s.year}`}>
              <BadgeCheck className="size-3" /> Scopus {s.quartile} · {s.year}
            </Badge>
          ) : (
            <Badge tone="warn">{s === null ? "Scopus not checked" : s.indexed ? "Scopus quartile unconfirmed" : "Not found in Scopus"}</Badge>
          )}
          {j.doaj && <Badge tone="good">DOAJ</Badge>}
        </div>
      </div>
      <p className="mt-2 text-[13.5px] leading-relaxed">
        {j.papersOnTopic.toLocaleString()} matching papers since {since}.
        {s?.quartile && (
          <span className="text-muted">
            {" "}
            CiteScore {s.citeScore}; percentile {s.percentile} in {s.subject ?? "its best subject"}.
          </span>
        )}
      </p>
      <p className="mt-1 text-[12.5px] text-muted">
        Impact Factor: not shown, because Clarivate licenses it.{" "}
        {j.issn && (
          <a className="text-accent hover:underline" href={`https://mjl.clarivate.com/search-results?issn=${j.issn}`} target="_blank" rel="noreferrer">
            Look it up at Clarivate
          </a>
        )}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-4">
        {j.website && (
          <a href={j.website} target="_blank" rel="noreferrer" className={link}>
            <Globe className="size-3.5" /> Journal website
          </a>
        )}
        {s?.indexed && (
          <a href={s.url ?? "https://www.scopus.com/sources"} target="_blank" rel="noreferrer" className={link}>
            Scopus <ExternalLink className="size-3" />
          </a>
        )}
        {j.issn && (
          <a href={`https://www.scimagojr.com/journalsearch.php?q=${j.issn.replace("-", "")}`} target="_blank" rel="noreferrer" className={link}>
            Scimago <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </article>
  );
}

function Journals({ topic: initial }: { topic?: string }) {
  const [topic, setTopic] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{ topic: string; journals: JournalInfo[]; since: number } | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setData({ topic, ...(await post<{ journals: JournalInfo[]; since: number }>("/api/journals", { topic })) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not find journals");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <input value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, in 2 to 4 words" aria-label="Journal topic" className={cn(input, "min-w-0 flex-1")} />
        <Button type="submit" variant="primary" size="sm" className="h-9" loading={busy} disabled={topic.trim().length < 3}>
          Find journals
        </Button>
      </form>
      <p className="mb-4 mt-2 text-[12.5px] leading-relaxed text-muted">
        Journals ranked in Scopus come first, then by how many papers with these words they published recently (OpenAlex). A journal that is not in Scopus deserves extra care, because some charge fees without real peer review. Quartiles are worked out from the
        journal&apos;s best subject percentile in Scopus: Q1 is the top 25%. Scimago quartiles use a different measure and can differ. Check a
        journal&apos;s scope before you submit.
      </p>
      {error && (
        <Callout tone="bad" icon={<AlertTriangle />}>
          {error}
        </Callout>
      )}
      {data &&
        (data.journals.length ? (
          <div className="space-y-3">
            {data.journals.map((j) => (
              <JournalCard key={j.id} j={j} since={data.since} />
            ))}
          </div>
        ) : (
          <Empty icon={<Search className="size-5" />} title="No journals found">
            Use fewer or broader words than “{data.topic}”.
          </Empty>
        ))}
    </div>
  );
}

export function VenuesPanel({ about, topic }: { about?: string; topic?: string }) {
  const [view, setView] = useState<"conferences" | "journals">("conferences");
  return (
    <div>
      <Segmented
        className="mb-4"
        value={view}
        onChange={setView}
        options={[
          { value: "conferences", label: "Conferences" },
          { value: "journals", label: "Journals" },
        ]}
      />
      {/* Both stay mounted so switching keeps results and filters. */}
      <div hidden={view !== "conferences"}>
        <Conferences about={about} />
      </div>
      <div hidden={view !== "journals"}>
        <Journals topic={topic} />
      </div>
    </div>
  );
}
