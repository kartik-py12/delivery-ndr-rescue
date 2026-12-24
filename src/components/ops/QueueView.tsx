"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Bot, Headset, Inbox, Search, User, UserRound, X } from "lucide-react";
import {
  LANGUAGE_NAMES,
  OUTCOMES,
  OUTCOME_LABELS,
  REASONS,
  REASON_LABELS,
  SOURCES,
  STATUSES,
  STATUS_LABELS,
  label,
  outcomeTone,
  statusTone,
  timeAgo,
  displayName,
} from "@/lib/ops/format";
import { filtersToSearch, type QueueFilters } from "@/lib/ops/filters";
import type { Metrics, QueuePage, QueueRow } from "@/lib/ops/types";
import { EmptyState, LangBadge, Pill } from "@/components/ui/primitives";
import { LiveIndicator } from "./LiveIndicator";
import { MetricCards } from "./MetricCards";
import { usePoll } from "./usePoll";

interface Props {
  initial: QueuePage;
  initialMetrics: Metrics;
  initialFilters: QueueFilters;
  brands: string[];
}

const PAGE = 50;

export function QueueView({ initial, initialMetrics, initialFilters, brands }: Props) {
  const router = useRouter();
  const [filters, setFilters] = useState<QueueFilters>({ ...initialFilters, cursor: undefined });
  const [limit, setLimit] = useState(initialFilters.limit ?? PAGE);
  const [q, setQ] = useState(initialFilters.q ?? "");
  const searchRef = useRef<HTMLInputElement>(null);

  const search = filtersToSearch({ ...filters, limit: limit === PAGE ? undefined : limit });
  // Briefly highlight rows whose activity changed since the previous poll.
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = usePoll<QueuePage>(`/api/ops/conversations${search}`, 3000, initial, (next, prevPage) => {
    const before = new Map(prevPage.rows.map((r) => [r.id, r.lastActivityAt]));
    const changed = new Set(next.rows.filter((r) => before.has(r.id) && before.get(r.id) !== r.lastActivityAt).map((r) => r.id));
    if (!changed.size) return;
    setFlash(changed);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(new Set()), 2000);
  });
  const metricsUrl = `/api/ops/metrics${filtersToSearch({ brand: filters.brand, source: filters.source })}`;
  const metrics = usePoll<Metrics>(metricsUrl, 6000, initialMetrics);

  // Keep the URL in sync so views can be shared and survive reloads, without a server round trip.
  useEffect(() => {
    const url = `/ops${filtersToSearch({ ...filters, limit: undefined })}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, [filters]);

  // Debounce the AWB search so each keystroke doesn't hit the database.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (q.trim() || undefined) ? f : { ...f, q: q.trim() || undefined })), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const now = useMemo(() => (queue.updatedAt ?? Date.parse(queue.data.generatedAt)), [queue.updatedAt, queue.data.generatedAt]);
  const set = (k: keyof QueueFilters, v: string | undefined) => {
    setLimit(PAGE);
    setFilters((f) => ({ ...f, [k]: v || undefined }));
  };
  const activeCount = (["status", "reason", "brand", "language", "outcome", "source", "takeover", "q"] as const).filter((k) => filters[k]).length;
  const view = filters.view ?? "all";
  const rows = queue.data.rows;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">NDR queue</h1>
          <p className="mt-1 text-sm text-zinc-500">Every failed COD delivery the agent is working on, newest activity first.</p>
        </div>
        <LiveIndicator state={queue.state === "offline" || metrics.state === "offline" ? "offline" : queue.state} updatedAt={queue.updatedAt} />
      </div>

      <MetricCards m={metrics.data} />

      <div className="rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-zinc-100 px-3 pt-2">
          {(
            [
              ["all", "All conversations", queue.data.counts.all],
              ["attention", "Needs attention", queue.data.counts.attention],
            ] as const
          ).map(([v, text, count]) => (
            <button
              key={v}
              type="button"
              onClick={() => set("view", v === "all" ? undefined : v)}
              className={clsx(
                "relative -mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-[13px] font-medium transition-colors",
                view === v ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800",
              )}
            >
              {text}
              <span
                className={clsx(
                  "rounded-full px-1.5 py-px text-[11px] tabular-nums",
                  v === "attention" && count > 0 ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-600",
                )}
              >
                {count}
              </span>
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 p-3">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search AWB or NDR id"
              aria-label="Search AWB"
              className="h-8 w-full rounded-lg border border-zinc-200 bg-zinc-50/60 pl-8 pr-8 text-[13px] outline-none placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white"
            />
            <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-zinc-200 bg-white px-1 font-mono text-[10px] text-zinc-400 sm:block">/</kbd>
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
              ["taken", "Taken over"],
              ["mine", "Taken over by me"],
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
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
            >
              <X className="size-3.5" /> Clear {activeCount}
            </button>
          )}
        </div>

        {rows.length === 0 ? (
          <EmptyState icon={<Inbox className="size-5" />} title={view === "attention" ? "Nothing needs a human right now" : "No conversations match"}>
            {view === "attention" ? "Hand-offs and taken-over chats will show up here." : "Try clearing a filter, or start a demo chat from the home page."}
          </EmptyState>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 z-10 bg-zinc-50/95 text-[11px] font-medium uppercase tracking-wide text-zinc-500 backdrop-blur">
                  <tr>
                    <th className="py-2 pl-4 pr-3 font-medium">Customer · AWB</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Outcome</th>
                    <th className="w-[34%] px-3 py-2 font-medium">Last message</th>
                    <th className="py-2 pl-3 pr-4 text-right font-medium">Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("a")) return;
                        router.push(`/ops/c/${r.id}`);
                      }}
                      className={clsx(
                        "group cursor-pointer transition-colors hover:bg-zinc-50",
                        flash.has(r.id) && "bg-emerald-50/70",
                        r.needsAttention && "shadow-[inset_3px_0_0_#f59e0b]",
                      )}
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <Link href={`/ops/c/${r.id}`} className="block outline-none">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-zinc-900">{r.customerFirstName}</span>
                            <LangBadge lang={r.language} />
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500">
                            <span className="font-mono">{r.awb}</span>
                            <span className="text-zinc-300">·</span>
                            <span className="truncate">{r.brand}</span>
                          </div>
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-zinc-700">{label(REASON_LABELS, r.reason)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <Pill tone={statusTone(r.status)} dot>
                            {label(STATUS_LABELS, r.status)}
                          </Pill>
                          {r.takeoverBy && <TakeoverMarker user={r.takeoverBy} />}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">{r.outcome ? <Pill tone={outcomeTone(r.outcome)}>{label(OUTCOME_LABELS, r.outcome)}</Pill> : <span className="text-zinc-400">—</span>}</td>
                      <td className="max-w-0 px-3 py-2.5">
                        <MessagePreview row={r} />
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-right text-xs tabular-nums text-zinc-500">
                        {timeAgo(r.lastActivityAt, now)}
                        {r.source !== "live" && <div className="mt-0.5 text-[10px] uppercase tracking-wide text-zinc-400">{r.source}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phone list */}
            <ul className="divide-y divide-zinc-100 md:hidden">
              {rows.map((r) => (
                <li key={r.id} className={clsx(flash.has(r.id) && "bg-emerald-50/70", r.needsAttention && "shadow-[inset_3px_0_0_#f59e0b]")}>
                  <Link href={`/ops/c/${r.id}`} className="block px-4 py-3 active:bg-zinc-50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-medium text-zinc-900">{r.customerFirstName}</span>
                        <LangBadge lang={r.language} />
                        <span className="truncate font-mono text-xs text-zinc-500">{r.awb}</span>
                      </div>
                      <span className="shrink-0 text-xs text-zinc-500">{timeAgo(r.lastActivityAt, now)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Pill tone={statusTone(r.status)} dot>
                        {label(STATUS_LABELS, r.status)}
                      </Pill>
                      {r.outcome && <Pill tone={outcomeTone(r.outcome)}>{label(OUTCOME_LABELS, r.outcome)}</Pill>}
                      <span className="text-xs text-zinc-500">
                        {label(REASON_LABELS, r.reason)} · {r.brand}
                      </span>
                      {r.takeoverBy && <TakeoverMarker user={r.takeoverBy} />}
                    </div>
                    <div className="mt-1.5">
                      <MessagePreview row={r} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2.5 text-xs text-zinc-500">
              <span>
                Showing {rows.length} of {view === "attention" ? queue.data.counts.attention : queue.data.counts.all}
              </span>
              {queue.data.nextCursor && (
                <button type="button" onClick={() => setLimit((l) => Math.min(l + PAGE, 200))} className="rounded-md px-2 py-1 font-medium text-zinc-700 hover:bg-zinc-100">
                  Load more
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function TakeoverMarker({ user }: { user: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-white">
      <Headset className="size-3" /> Taken over by {displayName(user)}
    </span>
  );
}

function MessagePreview({ row }: { row: QueueRow }) {
  const m = row.lastMessage;
  if (!m) return <span className="text-xs text-zinc-400">No messages yet</span>;
  const Icon = m.author === "customer" ? UserRound : m.author === "ops" ? Headset : m.author === "bot" ? Bot : User;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Icon className={clsx("size-3.5 shrink-0", m.author === "customer" ? "text-sky-500" : m.author === "ops" ? "text-zinc-900" : "text-zinc-400")} />
      <span className={clsx("truncate text-[13px]", m.author === "customer" ? "text-zinc-900" : "text-zinc-500")}>{m.text}</span>
      {row.handoffReason && row.status === "handed_off" && (
        <span className="ml-auto hidden shrink-0 rounded bg-amber-50 px-1.5 py-px text-[10px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200 lg:inline">
          {row.handoffReason.replace(/_/g, " ")}
        </span>
      )}
    </div>
  );
}

function FilterSelect({ label: text, value, onChange, options }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void; options: [string, string][] | readonly (readonly [string, string])[] }) {
  return (
    <label className="relative">
      <span className="sr-only">{text}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
        className={clsx(
          "h-8 appearance-none rounded-lg border bg-white pl-2.5 pr-7 text-[13px] outline-none transition-colors focus:border-zinc-400",
          value ? "border-zinc-900 font-medium text-zinc-900" : "border-zinc-200 text-zinc-600",
        )}
      >
        <option value="">{text}: all</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <svg className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-zinc-400" viewBox="0 0 12 12" aria-hidden>
        <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </label>
  );
}
