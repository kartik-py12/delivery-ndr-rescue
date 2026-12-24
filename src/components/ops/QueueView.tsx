"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Bot, Headset, Inbox, Search, UserPlus, UserRound, X } from "lucide-react";
import {
  LANGUAGE_NAMES,
  OUTCOMES,
  OUTCOME_LABELS,
  REASONS,
  REASON_LABELS,
  SOURCES,
  STATUSES,
  STATUS_LABELS,
  displayName,
  label,
  outcomeTone,
  statusTone,
  timeAgo,
} from "@/lib/ops/format";
import { filtersToSearch, type QueueFilters, type QueueView as View } from "@/lib/ops/filters";
import type { ActivityItem, Metrics, QueueCounts, QueuePage, QueueRow } from "@/lib/ops/types";
import { Button, EmptyState, Kbd, LangBadge, Pill } from "@/components/ui/primitives";
import { ActivityFeed } from "./ActivityFeed";
import { LiveIndicator } from "./LiveIndicator";
import { MetricStrip } from "./MetricStrip";
import { useChrome } from "./OpsChrome";
import { useHotkeys } from "./useHotkeys";
import { usePoll } from "./usePoll";

interface Props {
  initial: QueuePage;
  initialMetrics: Metrics;
  initialFilters: QueueFilters;
  initialActivity: ActivityItem[];
  brands: string[];
}

const PAGE = 50;

const VIEWS: { value: View; label: string; count: keyof QueueCounts; empty: [string, string] }[] = [
  { value: "all", label: "All", count: "all", empty: ["No conversations match", "Clear a filter, or simulate a customer to start one."] },
  { value: "attention", label: "Needs a human", count: "attention", empty: ["Nobody is waiting for the desk", "Hand-offs and taken-over chats land here."] },
  { value: "confirming", label: "Awaiting confirmation", count: "confirming", empty: ["Nothing waiting on a yes", "Chats where the agent read a change back appear here."] },
  { value: "resolved_today", label: "Resolved today", count: "resolvedToday", empty: ["Nothing resolved yet today", "Resolved chats since midnight IST show here."] },
  { value: "opted_out", label: "Opted out", count: "optedOut", empty: ["No opt-outs", "Customers who replied STOP are listed here; they're never messaged again."] },
];

export function QueueView({ initial, initialMetrics, initialFilters, initialActivity, brands }: Props) {
  const router = useRouter();
  const { openSimulate } = useChrome();
  const [filters, setFilters] = useState<QueueFilters>({ ...initialFilters, cursor: undefined });
  const [limit, setLimit] = useState(initialFilters.limit ?? PAGE);
  const [q, setQ] = useState(initialFilters.q ?? "");
  const [selected, setSelected] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const search = filtersToSearch({ ...filters, limit: limit === PAGE ? undefined : limit });
  // Rows that changed or appeared since the previous poll get a brief highlight.
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = usePoll<QueuePage>(`/api/ops/conversations${search}`, 3000, initial, (next, prev) => {
    const before = new Map(prev.rows.map((r) => [r.id, r.lastActivityAt]));
    const changed = new Set(next.rows.filter((r) => before.get(r.id) !== r.lastActivityAt).map((r) => r.id));
    if (!changed.size || prev.rows.length === 0) return;
    setFlash(changed);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(new Set()), 2300);
  });
  const metrics = usePoll<Metrics>(`/api/ops/metrics${filtersToSearch({ brand: filters.brand, source: filters.source })}`, 6000, initialMetrics);

  // Filters live in the URL so a view can be shared and survives reloads, without a server round trip.
  useEffect(() => {
    const url = `/ops${filtersToSearch({ ...filters, limit: undefined })}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, [filters]);

  // Debounce the search so each keystroke doesn't hit the database.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (q.trim() || undefined) ? f : { ...f, q: q.trim() || undefined })), 250);
    return () => clearTimeout(t);
  }, [q]);

  const rows = queue.data.rows;
  const now = useMemo(() => queue.updatedAt ?? Date.parse(queue.data.generatedAt), [queue.updatedAt, queue.data.generatedAt]);
  const view = filters.view ?? "all";
  const activeView = VIEWS.find((v) => v.value === view) ?? VIEWS[0];
  const selectedIndex = rows.findIndex((r) => r.id === selected);

  const set = (k: keyof QueueFilters, v: string | undefined) => {
    setLimit(PAGE);
    setFilters((f) => ({ ...f, [k]: v || undefined }));
  };
  const move = (delta: number) => {
    if (!rows.length) return;
    const i = selectedIndex < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.min(Math.max(selectedIndex + delta, 0), rows.length - 1);
    setSelected(rows[i].id);
    rowRefs.current.get(rows[i].id)?.scrollIntoView({ block: "nearest" });
  };

  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    Enter: () => {
      const a = document.activeElement;
      if (!selected || !(a === document.body || a?.closest("tbody"))) return false;
      router.push(`/ops/c/${selected}`);
    },
    "/": () => searchRef.current?.focus(),
    ...Object.fromEntries(VIEWS.map((v, i) => [String(i + 1), () => set("view", v.value === "all" ? undefined : v.value)])),
  });

  const activeCount = (["status", "reason", "brand", "language", "outcome", "source", "takeover", "q"] as const).filter((k) => filters[k]).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-[19px] font-semibold tracking-[-0.01em]">NDR queue</h1>
            <LiveIndicator state={queue.state === "offline" || metrics.state === "offline" ? "offline" : queue.state} updatedAt={queue.updatedAt} />
          </div>
          <p className="mt-1 text-[13px] text-ink-3">Every failed COD delivery the agent is working on, latest activity first.</p>
        </div>
        <Button variant="secondary" onClick={openSimulate}>
          <UserPlus className="size-3.5" aria-hidden /> Simulate a customer <Kbd className="ml-1">N</Kbd>
        </Button>
      </div>

      <MetricStrip m={metrics.data} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-label="Conversations" className="min-w-0 rounded-lg border border-line bg-surface">
          {/* Saved views */}
          <div className="scrollbar-thin flex items-center gap-0.5 overflow-x-auto border-b border-line px-2" role="tablist" aria-label="Saved views">
            {VIEWS.map((v, i) => {
              const count = queue.data.counts[v.count] ?? 0;
              const on = view === v.value;
              return (
                <button
                  key={v.value}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  title={`Press ${i + 1}`}
                  onClick={() => set("view", v.value === "all" ? undefined : v.value)}
                  className={clsx(
                    "relative -mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-[13px] font-medium transition-colors",
                    on ? "border-ink text-ink" : "border-transparent text-ink-3 hover:text-ink",
                  )}
                >
                  {v.label}
                  <span
                    className={clsx(
                      "num rounded px-1.5 py-px text-[11px]",
                      v.value === "attention" && count > 0 ? "bg-warn-soft text-warn-text" : "bg-subtle text-ink-3",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2.5">
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && (e.currentTarget.blur(), setQ(""))}
                placeholder="Search AWB or NDR id"
                aria-label="Search AWB or NDR id"
                className="h-8 w-full rounded-md border border-line bg-subtle pr-8 pl-8 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:border-accent focus:bg-surface"
              />
              <Kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex">/</Kbd>
            </div>
            <FilterSelect label="Status" value={filters.status} onChange={(v) => set("status", v)} options={STATUSES.map((s) => [s, STATUS_LABELS[s]])} />
            <FilterSelect label="Reason" value={filters.reason} onChange={(v) => set("reason", v)} options={REASONS.map((r) => [r, REASON_LABELS[r]])} />
            <FilterSelect label="Brand" value={filters.brand} onChange={(v) => set("brand", v)} options={brands.map((b) => [b, b])} />
            <FilterSelect label="Language" value={filters.language} onChange={(v) => set("language", v)} options={Object.entries(LANGUAGE_NAMES)} />
            <FilterSelect
              label="Outcome"
              value={filters.outcome}
              onChange={(v) => set("outcome", v)}
              options={[["none", "No outcome yet"], ...OUTCOMES.map((o) => [o, OUTCOME_LABELS[o]] as [string, string])]}
            />
            <FilterSelect label="Source" value={filters.source} onChange={(v) => set("source", v)} options={SOURCES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])} />
            <FilterSelect
              label="Owner"
              value={filters.takeover}
              onChange={(v) => set("takeover", v)}
              options={[
                ["bot", "Bot"],
                ["taken", "Desk"],
                ["mine", "Me"],
              ]}
            />
            {activeCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setLimit(PAGE);
                  setFilters({ view: filters.view });
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-ink-3 hover:bg-subtle hover:text-ink"
              >
                <X className="size-3.5" aria-hidden /> Clear {activeCount}
              </button>
            )}
          </div>

          {rows.length === 0 ? (
            <EmptyState icon={<Inbox className="size-4" />} title={activeCount ? "No conversations match these filters" : activeView.empty[0]}>
              {activeCount ? "Clear a filter to see more." : activeView.empty[1]}
            </EmptyState>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block">
                <table className="w-full table-fixed text-left text-[13px]">
                  <caption className="sr-only">Conversations, latest activity first. Use J and K to move, Enter to open.</caption>
                  <thead className="text-[11.5px] text-ink-3">
                    <tr className="border-b border-line">
                      <th scope="col" className="w-[24%] py-2 pr-3 pl-4 font-medium">Customer · AWB</th>
                      <th scope="col" className="w-[12%] px-3 py-2 font-medium">Reason</th>
                      <th scope="col" className="w-[15%] px-3 py-2 font-medium">Status</th>
                      <th scope="col" className="w-[14%] px-3 py-2 font-medium">Outcome</th>
                      <th scope="col" className="px-3 py-2 font-medium">Last message</th>
                      <th scope="col" className="w-[92px] py-2 pr-4 pl-3 text-right font-medium">Activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr
                        key={r.id}
                        ref={(el) => {
                          if (el) rowRefs.current.set(r.id, el);
                          else rowRefs.current.delete(r.id);
                        }}
                        aria-selected={selected === r.id}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest("a")) return;
                          router.push(`/ops/c/${r.id}`);
                        }}
                        className={clsx(
                          "group cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-subtle",
                          flash.has(r.id) && "row-flash",
                          selected === r.id && "bg-accent-soft/60 hover:bg-accent-soft",
                        )}
                      >
                        <td className="relative py-2.5 pr-3 pl-4">
                          {(r.needsAttention || selected === r.id) && (
                            <span className={clsx("absolute inset-y-0 left-0 w-[3px]", selected === r.id ? "bg-accent" : "bg-warn")} aria-hidden />
                          )}
                          <Link href={`/ops/c/${r.id}`} className="block min-w-0 outline-none" onFocus={() => setSelected(r.id)}>
                            <span className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-ink">{r.customerFirstName}</span>
                              <LangBadge lang={r.language} />
                              {r.needsAttention && <span className="sr-only">needs a human</span>}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                              <span className="num font-mono">{r.awb}</span>
                              <span aria-hidden>·</span>
                              <span className="truncate">{r.brand}</span>
                            </span>
                          </Link>
                        </td>
                        <td className="truncate px-3 py-2.5 text-ink-2">{label(REASON_LABELS, r.reason)}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-col items-start gap-1">
                            <Pill tone={statusTone(r.status)} dot>
                              {label(STATUS_LABELS, r.status)}
                            </Pill>
                            {r.takeoverBy && <TakeoverMarker user={r.takeoverBy} />}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">{r.outcome ? <Pill tone={outcomeTone(r.outcome)}>{label(OUTCOME_LABELS, r.outcome)}</Pill> : <span className="text-ink-3">—</span>}</td>
                        <td className="px-3 py-2.5">
                          <MessagePreview row={r} />
                        </td>
                        <td className="num py-2.5 pr-4 pl-3 text-right text-xs whitespace-nowrap text-ink-3">
                          {timeAgo(r.lastActivityAt, now)}
                          {r.source !== "live" && <div className="mt-0.5 text-[10px] text-ink-3/80">{r.source}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Phone list */}
              <ul className="divide-y divide-line md:hidden">
                {rows.map((r) => (
                  <li key={r.id} className={clsx("relative", flash.has(r.id) && "row-flash")}>
                    {r.needsAttention && <span className="absolute inset-y-0 left-0 w-[3px] bg-warn" aria-hidden />}
                    <Link href={`/ops/c/${r.id}`} className="block px-4 py-3 active:bg-subtle">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="font-medium text-ink">{r.customerFirstName}</span>
                          <LangBadge lang={r.language} />
                          <span className="num truncate font-mono text-xs text-ink-3">{r.awb}</span>
                        </div>
                        <span className="num shrink-0 text-xs text-ink-3">{timeAgo(r.lastActivityAt, now)}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Pill tone={statusTone(r.status)} dot>
                          {label(STATUS_LABELS, r.status)}
                        </Pill>
                        {r.outcome && <Pill tone={outcomeTone(r.outcome)}>{label(OUTCOME_LABELS, r.outcome)}</Pill>}
                        {r.takeoverBy && <TakeoverMarker user={r.takeoverBy} />}
                        <span className="text-xs text-ink-3">
                          {label(REASON_LABELS, r.reason)} · {r.brand}
                        </span>
                      </div>
                      <div className="mt-1.5">
                        <MessagePreview row={r} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-ink-3">
                <span className="num">
                  {rows.length} of {queue.data.counts[activeView.count] ?? rows.length}
                  <span className="ml-3 hidden lg:inline">
                    <Kbd>J</Kbd> <Kbd>K</Kbd> move · <Kbd>↵</Kbd> open
                  </span>
                </span>
                {queue.data.nextCursor && (
                  <Button variant="ghost" size="sm" onClick={() => setLimit((l) => Math.min(l + PAGE, 200))}>
                    Load more
                  </Button>
                )}
              </div>
            </>
          )}
        </section>

        <ActivityFeed initial={initialActivity} className="xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)]" />
      </div>
    </div>
  );
}

function TakeoverMarker({ user }: { user: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warn-text">
      <Headset className="size-3" aria-hidden /> {displayName(user)} has it
    </span>
  );
}

function MessagePreview({ row }: { row: QueueRow }) {
  const m = row.lastMessage;
  if (!m) return <span className="text-xs text-ink-3">No messages yet</span>;
  const Icon = m.author === "customer" ? UserRound : m.author === "ops" ? Headset : Bot;
  const who = m.author === "customer" ? "Customer" : m.author === "ops" ? "Desk" : "Agent";
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Icon className={clsx("size-3.5 shrink-0", m.author === "customer" ? "text-accent-text" : "text-ink-3")} aria-label={who} />
      <span className={clsx("truncate text-[13px]", m.author === "customer" ? "text-ink" : "text-ink-3")}>{m.text}</span>
      {row.handoffReason && row.status === "handed_off" && (
        <span className="ml-auto hidden shrink-0 rounded bg-warn-soft px-1.5 py-px text-[10.5px] font-medium text-warn-text lg:inline">{row.handoffReason.replace(/_/g, " ")}</span>
      )}
    </div>
  );
}

function FilterSelect({ label: text, value, onChange, options }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <label className="relative">
      <span className="sr-only">{text}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
        className={clsx(
          "h-8 max-w-[11rem] appearance-none truncate rounded-md border bg-surface pr-7 pl-2.5 text-[13px] outline-none transition-colors focus:border-accent",
          value ? "border-accent-line bg-accent-soft font-medium text-accent-text" : "border-line text-ink-2 hover:border-line-strong",
        )}
      >
        <option value="">{text}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <svg className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-ink-3" viewBox="0 0 12 12" aria-hidden>
        <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </label>
  );
}
