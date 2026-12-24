"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import {
  BellRing,
  Bot,
  Brain,
  Check,
  CheckCheck,
  CircleCheck,
  CircleDot,
  Copy,
  Headset,
  LifeBuoy,
  MessageSquarePlus,
  PackageX,
  RotateCcw,
  Search,
  ServerCog,
  ShieldCheck,
  Ban,
  UserRound,
  Repeat,
} from "lucide-react";
import { OUTCOME_LABELS, REASON_LABELS, displayName, formatClock, formatDelta, formatDay, label } from "@/lib/ops/format";
import type { TimelineEvent } from "@/lib/ops/types";

type P = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v));
const get = (p: P, ...keys: string[]) => {
  for (const k of keys) if (p[k] !== undefined && p[k] !== null && p[k] !== "") return p[k];
  return undefined;
};
const isTrue = (v: unknown) => v === true || v === "true";
const idemKey = (e: TimelineEvent) => s(get(e.payload, "idempotency_key", "idempotencyKey")) || null;
const isWriteEvent = (e: TimelineEvent) => ["tms_call", "tms_write", "tms_write_deduped", "tms_write_failed", "tms_write_unknown", "write_deduped", "duplicate_prevented"].includes(e.type);

type Item = { kind: "event"; e: TimelineEvent } | { kind: "write"; key: string; events: TimelineEvent[] };

/** Consecutive TMS calls and the write result that share an Idempotency-Key render as one write-back card. */
function groupEvents(events: TimelineEvent[]): Item[] {
  const items: Item[] = [];
  for (const e of events) {
    const key = isWriteEvent(e) ? idemKey(e) : null;
    const last = items[items.length - 1];
    if (key && last?.kind === "write" && last.key === key) last.events.push(e);
    else if (key) items.push({ kind: "write", key, events: [e] });
    else items.push({ kind: "event", e });
  }
  return items;
}

type Tone = "zinc" | "emerald" | "amber" | "rose" | "sky" | "violet" | "dark";
const NODE: Record<Tone, string> = {
  zinc: "bg-white text-zinc-500 ring-zinc-200",
  emerald: "bg-emerald-50 text-emerald-600 ring-emerald-200",
  amber: "bg-amber-50 text-amber-600 ring-amber-200",
  rose: "bg-rose-50 text-rose-600 ring-rose-200",
  sky: "bg-sky-50 text-sky-600 ring-sky-200",
  violet: "bg-violet-50 text-violet-600 ring-violet-200",
  dark: "bg-zinc-900 text-white ring-zinc-900",
};

interface Spec {
  icon: React.ComponentType<{ className?: string }>;
  tone: Tone;
  title: string;
  detail?: React.ReactNode;
  compact?: boolean;
}

function describe(e: TimelineEvent): Spec {
  const p = e.payload;
  switch (e.type) {
    case "ndr_received":
      return {
        icon: PackageX,
        tone: "rose",
        title: `NDR received · ${label(REASON_LABELS, s(get(p, "reason_code", "reason")))}`,
        detail: (
          <>
            {get(p, "courier_remark") !== undefined && <p className="text-zinc-600">“{s(p.courier_remark)}”</p>}
            <Chips items={[["NDR", s(get(p, "ndr_id"))], ["attempt", s(get(p, "attempt_no"))], ["via", s(get(p, "via", "source"))]]} />
          </>
        ),
      };
    case "conversation_started":
      return { icon: MessageSquarePlus, tone: "sky", title: "Conversation started", detail: <Chips items={[["channel", s(get(p, "channel"))], ["language hint", s(get(p, "language_hint"))]]} /> };
    case "message_out": {
      const author = s(get(p, "author")) || "bot";
      return { icon: author === "ops" ? Headset : Bot, tone: "zinc", compact: true, title: author === "ops" ? "Desk sent a message" : `Agent replied${p.template ? ` · ${s(p.template)}` : ""}` };
    }
    case "message_in":
      return { icon: UserRound, tone: "zinc", compact: true, title: `Customer replied${p.detected_language ? ` · ${s(p.detected_language).toUpperCase()}` : ""}` };
    case "decision": {
      const intent = s(get(p, "intent", "action"));
      const slot = get(p, "slot");
      return {
        icon: Brain,
        tone: "violet",
        title: `Decision · ${intent.replace(/_/g, " ")}`,
        detail: (
          <Chips
            items={[
              ["by", s(get(p, "by", "engine"))],
              ["confidence", s(get(p, "confidence"))],
              ["date", s(get(p, "date"))],
              ["slot", typeof slot === "object" ? JSON.stringify(slot) : s(slot)],
              ["pincode valid", s(get(p, "pincode_valid"))],
              ["serviceable", s(get(p, "serviceable"))],
            ]}
          />
        ),
      };
    }
    case "confirmation_requested":
      return { icon: CircleDot, tone: "violet", title: `Read back for confirmation · ${s(get(p, "action"))}` };
    case "confirmed":
      return { icon: CheckCheck, tone: "emerald", title: `Customer confirmed · ${s(get(p, "action")).replace(/_/g, " ")}` };
    case "resolved":
      return { icon: CircleCheck, tone: "emerald", title: `Resolved · ${label(OUTCOME_LABELS, s(get(p, "outcome")))}` };
    case "handoff":
      return { icon: LifeBuoy, tone: "amber", title: "Handed to the desk", detail: <p className="text-zinc-600">{s(get(p, "reason")).replace(/_/g, " ")}</p> };
    case "takeover":
      return { icon: Headset, tone: "dark", title: `${displayName(s(get(p, "by", "user")))} took over · bot paused` };
    case "release":
      return { icon: RotateCcw, tone: "sky", title: `${displayName(s(get(p, "by", "user")))} handed back to the bot` };
    case "reminder_sent":
      return { icon: BellRing, tone: "amber", title: "Reminder sent", detail: p.after_minutes !== undefined ? <p className="text-zinc-500">after {s(p.after_minutes)} min of silence</p> : undefined };
    case "opt_out":
    case "opted_out":
      return { icon: Ban, tone: "rose", title: "Customer opted out" };
    case "tms_call":
      return describeCall(e);
    default:
      return { icon: CircleDot, tone: "zinc", title: e.type.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), detail: <GenericPayload p={p} /> };
  }
}

function describeCall(e: TimelineEvent): Spec {
  const p = e.payload;
  const method = s(get(p, "method")) || "GET";
  const action = s(get(p, "action"));
  const verify = isTrue(get(p, "verified_by_read", "verifiedByRead"));
  const title = verify ? "Verified by read" : action === "pincode_check" ? "Pincode serviceability check" : `TMS ${method === "GET" ? "read" : "call"}${action ? ` · ${action.replace(/_/g, " ")}` : ""}`;
  return { icon: verify ? ShieldCheck : action === "pincode_check" ? Search : ServerCog, tone: verify ? "emerald" : "zinc", title, detail: <CallLine p={p} /> };
}

function httpTone(code: number | null) {
  if (code === null) return "bg-zinc-100 text-zinc-600 ring-zinc-200";
  if (code >= 200 && code < 300) return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  if (code === 429) return "bg-amber-50 text-amber-800 ring-amber-200";
  if (code >= 500) return "bg-rose-50 text-rose-700 ring-rose-200";
  return "bg-orange-50 text-orange-700 ring-orange-200";
}

function CallLine({ p, showKey = true }: { p: P; showKey?: boolean }) {
  const raw = get(p, "http_status", "httpStatus", "status");
  const code = raw !== undefined && /^\d{3}$/.test(s(raw)) ? Number(raw) : null;
  const err = s(get(p, "error_code", "errorCode", "error"));
  const retryAfter = get(p, "retry_after_s", "retryAfterSec", "retry_after");
  const key = s(get(p, "idempotency_key", "idempotencyKey"));
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded bg-zinc-100 px-1.5 py-px font-mono text-[10px] font-semibold text-zinc-700">{s(get(p, "method")) || "GET"}</span>
        <span className="min-w-0 truncate font-mono text-[11px] text-zinc-600">{s(get(p, "path", "url"))}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={clsx("rounded px-1.5 py-px font-mono text-[10px] font-semibold ring-1 ring-inset", httpTone(code))}>{code ?? (err ? err.toUpperCase() : "NO RESPONSE")}</span>
        {get(p, "attempt") !== undefined && <MiniTag>attempt {s(p.attempt)}</MiniTag>}
        {get(p, "latency_ms", "latencyMs") !== undefined && <MiniTag>{s(get(p, "latency_ms", "latencyMs"))} ms</MiniTag>}
        {retryAfter !== undefined && <MiniTag tone="amber">Retry-After {s(retryAfter)}s</MiniTag>}
        {code !== null && err && <MiniTag tone="rose">{err}</MiniTag>}
        {isTrue(get(p, "replayed")) && (
          <MiniTag tone="sky">
            <Repeat className="size-2.5" /> replayed
          </MiniTag>
        )}
        {isTrue(get(p, "verified_by_read", "verifiedByRead")) && (
          <MiniTag tone="emerald">
            <ShieldCheck className="size-2.5" /> verified by read
          </MiniTag>
        )}
      </div>
      {get(p, "note") !== undefined && <p className="text-[11px] text-zinc-500">{s(p.note)}</p>}
      {showKey && key && <KeyLine k={key} />}
    </div>
  );
}

function MiniTag({ children, tone = "zinc" }: { children: React.ReactNode; tone?: "zinc" | "amber" | "rose" | "sky" | "emerald" }) {
  const t = {
    zinc: "bg-white text-zinc-500 ring-zinc-200",
    amber: "bg-amber-50 text-amber-800 ring-amber-200",
    rose: "bg-rose-50 text-rose-700 ring-rose-200",
    sky: "bg-sky-50 text-sky-700 ring-sky-200",
    emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  }[tone];
  return <span className={clsx("inline-flex items-center gap-1 rounded px-1.5 py-px text-[10px] font-medium ring-1 ring-inset", t)}>{children}</span>;
}

export function KeyLine({ k }: { k: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(k).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="group inline-flex max-w-full items-center gap-1 rounded px-1 py-px text-left font-mono text-[10px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
      title="Copy Idempotency-Key"
    >
      <span className="shrink-0 text-zinc-400">key</span>
      <span className="truncate">{k}</span>
      {copied ? <Check className="size-3 shrink-0 text-emerald-600" /> : <Copy className="size-3 shrink-0 opacity-0 group-hover:opacity-100" />}
    </button>
  );
}

function Chips({ items }: { items: [string, string][] }) {
  const shown = items.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {shown.map(([k, v]) => (
        <span key={k} className="rounded bg-zinc-50 px-1.5 py-px text-[10px] text-zinc-600 ring-1 ring-inset ring-zinc-200">
          <span className="text-zinc-400">{k}</span> {v}
        </span>
      ))}
    </div>
  );
}

function GenericPayload({ p }: { p: P }) {
  const entries = Object.entries(p).slice(0, 8);
  if (!entries.length) return null;
  return <Chips items={entries.map(([k, v]) => [k.replace(/_/g, " "), s(v).slice(0, 80)])} />;
}

function WriteCard({ events }: { events: TimelineEvent[] }) {
  const calls = events.filter((e) => e.type === "tms_call");
  const result = [...events].reverse().find((e) => e.type !== "tms_call");
  const deduped = events.some((e) => ["tms_write_deduped", "write_deduped", "duplicate_prevented"].includes(e.type));
  const rp = result?.payload ?? {};
  const action = s(get(rp, "action") ?? get(calls[0]?.payload ?? {}, "action")) || "write";
  const status = result?.type === "tms_write" ? s(get(rp, "status")) || "succeeded" : result?.type === "tms_write_failed" ? "failed" : result?.type === "tms_write_unknown" ? "unknown" : calls.length ? "in flight" : "—";
  const key = idemKey(events[0]) ?? "";
  const replayed = events.some((e) => isTrue(get(e.payload, "replayed")));
  const verified = events.some((e) => isTrue(get(e.payload, "verified_by_read", "verifiedByRead")));
  const retries = Math.max(0, calls.filter((c) => s(get(c.payload, "method")) !== "GET").length - 1);
  const writePayload = get(rp, "payload");
  const ok = status === "succeeded";
  return (
    <div className={clsx("rounded-lg border bg-white", ok ? "border-emerald-200" : status === "failed" ? "border-rose-200" : "border-zinc-200")}>
      <div className={clsx("flex flex-wrap items-center gap-1.5 rounded-t-lg border-b px-3 py-2", ok ? "border-emerald-100 bg-emerald-50/60" : "border-zinc-100 bg-zinc-50")}>
        <span className="text-[12px] font-semibold text-zinc-900">Write-back · {action.replace(/_/g, " ")}</span>
        <span
          className={clsx(
            "rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide",
            ok ? "bg-emerald-600 text-white" : status === "failed" ? "bg-rose-600 text-white" : "bg-amber-500 text-white",
          )}
        >
          {status}
        </span>
        <span className="ml-auto flex flex-wrap gap-1">
          {retries > 0 && <MiniTag tone="amber">{retries} retr{retries === 1 ? "y" : "ies"}</MiniTag>}
          {replayed && <MiniTag tone="sky">idempotent replay</MiniTag>}
          {verified && <MiniTag tone="emerald">verified by read</MiniTag>}
          {deduped && <MiniTag tone="sky">duplicate prevented</MiniTag>}
        </span>
      </div>
      <ol className="divide-y divide-zinc-100">
        {calls.map((c, i) => (
          <li key={c.id} className="flex gap-2 px-3 py-2">
            <span className="mt-0.5 w-11 shrink-0 font-mono text-[10px] text-zinc-400">{i === 0 ? formatClock(c.createdAt, true) : formatDelta(Date.parse(c.createdAt) - Date.parse(calls[i - 1].createdAt))}</span>
            <div className="min-w-0 flex-1">
              <CallLine p={c.payload} showKey={false} />
            </div>
          </li>
        ))}
        {deduped &&
          events
            .filter((e) => ["tms_write_deduped", "write_deduped", "duplicate_prevented"].includes(e.type))
            .map((e) => (
              <li key={e.id} className="px-3 py-2 text-[11px] text-sky-700">
                <Repeat className="mr-1 inline size-3" /> {s(get(e.payload, "note")) || "Duplicate write matched the ledger; nothing sent"}
              </li>
            ))}
      </ol>
      <div className="space-y-1 border-t border-zinc-100 px-3 py-2">
        {writePayload !== undefined && typeof writePayload === "object" && writePayload !== null && Object.keys(writePayload).length > 0 && (
          <Chips items={Object.entries(writePayload as P).map(([k, v]) => [k, s(v)])} />
        )}
        {key && <KeyLine k={key} />}
      </div>
    </div>
  );
}

export function Timeline({ events }: { events: TimelineEvent[] }) {
  const [mode, setMode] = useState<"all" | "key">("all");
  const items = useMemo(() => groupEvents(events), [events]);
  const shown = mode === "all" ? items : items.filter((it) => it.kind === "write" || !describe(it.e).compact);
  // Gaps and day headers are computed before rendering so the render stays pure.
  const firstOf = (it: Item) => (it.kind === "write" ? it.events[0] : it.e);
  const lastAt = (it: Item) => Date.parse(it.kind === "write" ? it.events[it.events.length - 1].createdAt : it.e.createdAt);
  const meta = shown.map((it, i) => {
    const prev = i > 0 ? shown[i - 1] : null;
    const at = Date.parse(firstOf(it).createdAt);
    return {
      delta: prev ? at - lastAt(prev) : null,
      showDay: !prev || formatDay(firstOf(prev).createdAt) !== formatDay(firstOf(it).createdAt),
    };
  });

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs text-zinc-500">{events.length} events · IST</p>
        <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 text-[11px] font-medium">
          {(
            [
              ["all", "Everything"],
              ["key", "Key events"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setMode(v)} className={clsx("rounded-md px-2 py-1", mode === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800")}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-400">No events recorded yet.</p>
      ) : (
        <ol className="relative">
          {shown.map((it, idx) => {
            const first = firstOf(it);
            const { delta, showDay } = meta[idx];
            const day = formatDay(first.createdAt);
            const spec = it.kind === "event" ? describe(it.e) : null;
            const Icon = spec?.icon ?? ServerCog;
            const tone: Tone = spec?.tone ?? "dark";
            const last = idx === shown.length - 1;
            return (
              <li key={it.kind === "write" ? `w-${first.id}` : first.id} className="relative flex gap-3 pb-4">
                {!last && <span className="absolute left-[13px] top-7 bottom-0 w-px bg-zinc-200" aria-hidden />}
                <span className={clsx("relative z-[1] flex shrink-0 items-center justify-center rounded-full ring-1", NODE[tone], spec?.compact ? "mx-[5px] mt-1 size-[18px]" : "size-7")}>
                  <Icon className={spec?.compact ? "size-2.5" : "size-3.5"} />
                </span>
                <div className="min-w-0 flex-1">
                  {showDay && <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">{day}</p>}
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={clsx("min-w-0 truncate", spec?.compact ? "text-[12px] text-zinc-500" : "text-[13px] font-medium text-zinc-900")}>{spec ? spec.title : "Write-back to TMS"}</p>
                    <span className="shrink-0 font-mono text-[10px] text-zinc-400" title={first.createdAt}>
                      {formatClock(first.createdAt, true)}
                      {delta !== null && delta > 0 && <span className="ml-1 text-zinc-300">{formatDelta(delta)}</span>}
                    </span>
                  </div>
                  {it.kind === "write" ? (
                    <div className="mt-1.5">
                      <WriteCard events={it.events} />
                    </div>
                  ) : (
                    spec?.detail && <div className="mt-1 text-[12px]">{spec.detail}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
