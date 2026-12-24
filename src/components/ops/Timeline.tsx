"use client";

// Per-shipment audit log: every NDR, message, decision, TMS call and write, grouped by customer
// turn, with exact IST timestamps and the time between steps. TMS calls that share an
// Idempotency-Key fold into one write-back card that shows retries, 429s, 5xx, lost responses,
// replays, verify-by-read and prevented duplicates.
import { useMemo, useState } from "react";
import clsx from "clsx";
import {
  BellRing,
  Bot,
  Check,
  CircleCheck,
  CircleDot,
  Copy,
  Headset,
  LifeBuoy,
  MessageSquarePlus,
  PackageX,
  PauseCircle,
  Phone,
  RotateCcw,
  Search,
  ServerCog,
  ShieldCheck,
  Ban,
  UserRound,
  Repeat,
  Sparkles,
} from "lucide-react";
import { REASON_LABELS, displayName, formatClock, formatDelta, formatDay, label, type Tone } from "@/lib/ops/format";
import { WRITE_EVENT_TYPES, describeStep, groupWrites, httpStatus, idemKey, pick, splitTurns, str, writeHeadline, type WriteGroup } from "@/lib/ops/turns";
import { describeDecision } from "@/lib/ops/decisions";
import type { TimelineEvent } from "@/lib/ops/types";
import { Segmented } from "@/components/ui/primitives";

export interface EventSpec {
  icon: React.ComponentType<{ className?: string }>;
  tone: Tone;
  title: string;
  detail?: React.ReactNode;
  /** Message traffic: drawn small so decisions and writes stand out. */
  minor?: boolean;
}

const NODE: Record<Tone, string> = {
  neutral: "bg-surface text-ink-3 ring-line",
  accent: "bg-accent-soft text-accent-text ring-accent-line",
  ok: "bg-ok-soft text-ok-text ring-ok-line",
  warn: "bg-warn-soft text-warn-text ring-warn-line",
  bad: "bg-bad-soft text-bad-text ring-bad-line",
};

export function describeEvent(e: TimelineEvent): EventSpec {
  const p = e.payload;
  switch (e.type) {
    case "ndr_received":
      return {
        icon: PackageX,
        tone: "bad",
        title: `NDR received · ${label(REASON_LABELS, str(pick(p, "reason_code", "reason")))}`,
        detail: <Chips items={[["NDR", str(pick(p, "ndr_id"))], ["attempt", str(pick(p, "attempt_no"))], ["via", str(pick(p, "via", "source"))]]} />,
      };
    case "conversation_started":
      return { icon: MessageSquarePlus, tone: "neutral", title: "Conversation started", detail: <Chips items={[["channel", str(pick(p, "channel"))], ["language", str(pick(p, "language", "language_hint"))]]} /> };
    case "message_out": {
      const author = str(pick(p, "author")) || "bot";
      return { icon: author === "ops" ? Headset : Bot, tone: "neutral", minor: true, title: author === "ops" ? `${displayName(str(p.user)) || "Desk"} sent a message` : "Agent replied" };
    }
    case "message_in":
      return { icon: str(p.channel) === "voice" ? Phone : UserRound, tone: "neutral", minor: true, title: `Customer ${str(p.channel) === "voice" ? "spoke" : "replied"}` };
    case "takeover":
      return { icon: Headset, tone: "warn", title: `${displayName(str(pick(p, "user", "by")))} took over · bot paused` };
    case "release":
      return { icon: RotateCcw, tone: "accent", title: `${displayName(str(pick(p, "user", "by")))} handed back to the bot` };
    case "bot_paused":
      return { icon: PauseCircle, tone: "neutral", minor: true, title: `Bot stayed silent · ${displayName(str(p.takeover_by))} is handling` };
    case "handoff":
      return { icon: LifeBuoy, tone: "warn", title: `Handed to the desk · ${str(p.reason).replace(/_/g, " ")}` };
    case "reminder_sent":
      return { icon: BellRing, tone: "neutral", title: "Reminder sent after silence" };
    case "opt_out":
    case "opted_out":
      return { icon: Ban, tone: "bad", title: "Customer opted out · STOP honoured" };
    case "suppressed_opted_out":
      return { icon: Ban, tone: "bad", title: "Not messaged: this phone opted out earlier" };
    case "multi_order_detected":
      return { icon: CircleDot, tone: "neutral", title: `Same phone has ${str(p.other_open)} other open order(s); chat pinned to this AWB` };
    case "voice_call_started":
      return { icon: Phone, tone: "accent", title: "Voice call started" };
    case "tms_call": {
      const verify = pick(p, "verified_by_read", "verifiedByRead") === true || str(p.note).includes("verify");
      const pin = str(p.action) === "pincode_check" || str(p.path).includes("pincode");
      return {
        icon: verify ? ShieldCheck : pin ? Search : ServerCog,
        tone: verify ? "ok" : "neutral",
        title: verify ? "Read back from TMS to verify" : pin ? "Pincode serviceability check" : `TMS ${str(p.method) === "GET" ? "read" : "call"}`,
        detail: <CallLine p={p} />,
      };
    }
    case "pincode_check_failed":
      return { icon: Search, tone: "warn", title: `Pincode check failed · ${str(p.pincode)}` };
    default: {
      const step = describeStep(e);
      if (step) return { icon: step.tone === "ok" ? CircleCheck : Sparkles, tone: step.tone, title: step.title, detail: step.detail || step.source ? <p className="text-ink-3">{[step.source && `by ${step.source}`, step.detail].filter(Boolean).join(" · ")}</p> : undefined };
      if (e.type === "decision") {
        const d = describeDecision(p);
        return { icon: d.tone === "ok" ? CircleCheck : Sparkles, tone: d.tone, title: d.title, detail: d.detail ? <p className="text-ink-3">{d.detail}</p> : undefined };
      }
      return { icon: CircleDot, tone: "neutral", title: e.type.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), detail: <GenericPayload p={p} /> };
    }
  }
}

function httpTone(code: number | null) {
  if (code === null) return "bg-bad-soft text-bad-text ring-bad-line";
  if (code >= 200 && code < 300) return "bg-ok-soft text-ok-text ring-ok-line";
  if (code === 429) return "bg-warn-soft text-warn-text ring-warn-line";
  if (code >= 500) return "bg-bad-soft text-bad-text ring-bad-line";
  return "bg-warn-soft text-warn-text ring-warn-line";
}

export function CallLine({ p, showKey = true }: { p: Record<string, unknown>; showKey?: boolean }) {
  const code = httpStatus(p);
  const err = str(pick(p, "error_code", "errorCode", "error"));
  const retryAfter = pick(p, "retry_after_s", "retryAfterSec", "retry_after");
  const key = str(pick(p, "idempotency_key", "idempotencyKey"));
  const lost = code === null && /timeout/i.test(err);
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="rounded bg-subtle px-1.5 py-px font-mono text-[10px] font-semibold text-ink-2">{str(pick(p, "method")) || "GET"}</span>
        <span className="min-w-0 truncate font-mono text-[11px] text-ink-3">{str(pick(p, "path", "url"))}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className={clsx("rounded px-1.5 py-px font-mono text-[10px] font-semibold ring-1 ring-inset", httpTone(code))}>
          {code ?? (lost ? "RESPONSE LOST" : err ? err.toUpperCase() : "NO RESPONSE")}
        </span>
        {pick(p, "attempt") !== undefined && <MiniTag>attempt {str(p.attempt)}</MiniTag>}
        {pick(p, "latency_ms", "latencyMs") !== undefined && <MiniTag>{str(pick(p, "latency_ms", "latencyMs"))} ms</MiniTag>}
        {retryAfter !== undefined && <MiniTag tone="warn">Retry-After {str(retryAfter)}s</MiniTag>}
        {code !== null && err && <MiniTag tone="bad">{err}</MiniTag>}
        {(p.replayed === true || p.replayed === "true") && (
          <MiniTag tone="accent">
            <Repeat className="size-2.5" aria-hidden /> replayed
          </MiniTag>
        )}
        {(pick(p, "verified_by_read", "verifiedByRead") === true || pick(p, "verified_by_read") === "true") && (
          <MiniTag tone="ok">
            <ShieldCheck className="size-2.5" aria-hidden /> verified by read
          </MiniTag>
        )}
      </div>
      {pick(p, "note") !== undefined && <p className="text-[11px] text-ink-3">{str(p.note).replace(/_/g, " ")}</p>}
      {showKey && key && <KeyLine k={key} />}
    </div>
  );
}

export function MiniTag({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  const t: Record<Tone, string> = {
    neutral: "bg-surface text-ink-3 ring-line",
    accent: "bg-accent-soft text-accent-text ring-accent-line",
    warn: "bg-warn-soft text-warn-text ring-warn-line",
    bad: "bg-bad-soft text-bad-text ring-bad-line",
    ok: "bg-ok-soft text-ok-text ring-ok-line",
  };
  return <span className={clsx("inline-flex items-center gap-1 rounded px-1.5 py-px text-[10px] font-medium ring-1 ring-inset", t[tone])}>{children}</span>;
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
      className="group inline-flex max-w-full items-center gap-1 rounded px-1 py-px text-left font-mono text-[10px] text-ink-3 hover:bg-subtle hover:text-ink"
      title="Copy Idempotency-Key"
    >
      <span className="shrink-0 opacity-70">key</span>
      <span className="truncate">{k}</span>
      {copied ? <Check className="size-3 shrink-0 text-ok-text" aria-label="Copied" /> : <Copy className="size-3 shrink-0 opacity-0 group-hover:opacity-100" aria-hidden />}
    </button>
  );
}

function Chips({ items }: { items: [string, string][] }) {
  const shown = items.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {shown.map(([k, v]) => (
        <span key={k} className="rounded bg-subtle px-1.5 py-px text-[10.5px] text-ink-2">
          <span className="text-ink-3">{k}</span> {v}
        </span>
      ))}
    </div>
  );
}

function GenericPayload({ p }: { p: Record<string, unknown> }) {
  const entries = Object.entries(p).slice(0, 6);
  if (!entries.length) return null;
  return <Chips items={entries.map(([k, v]) => [k.replace(/_/g, " "), str(v).slice(0, 60)])} />;
}

const STATUS_BADGE: Record<WriteGroup["status"], { text: string; cls: string }> = {
  succeeded: { text: "written", cls: "bg-ok text-white" },
  deduped: { text: "duplicate prevented", cls: "bg-accent text-accent-fg" },
  unknown: { text: "not confirmed yet", cls: "bg-warn text-[#1d1300]" },
  failed: { text: "failed", cls: "bg-bad text-white" },
  blocked: { text: "blocked by ledger", cls: "bg-bad text-white" },
  in_flight: { text: "in flight", cls: "bg-ink-3 text-white" },
};

/** One write-back: every attempt with its HTTP result and the time since the previous attempt. */
export function WriteCard({ w, compact }: { w: WriteGroup; compact?: boolean }) {
  const badge = w.action === "sandbox_ndr" && w.status === "succeeded" ? { ...STATUS_BADGE.succeeded, text: "created" } : STATUS_BADGE[w.status];
  const ok = w.status === "succeeded" || w.status === "deduped";
  return (
    <div className={clsx("overflow-hidden rounded-md border bg-surface", ok ? "border-ok-line" : w.status === "unknown" ? "border-warn-line" : w.status === "in_flight" ? "border-line" : "border-bad-line")}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-subtle/60 px-2.5 py-1.5">
        <ServerCog className="size-3.5 text-ink-3" aria-hidden />
        <span className="text-[12px] font-semibold text-ink">TMS write · {w.action.replace(/_/g, " ")}</span>
        <span className={clsx("rounded-full px-1.5 py-px text-[10px] font-semibold", badge.cls)}>{badge.text}</span>
        <span className="ml-auto flex flex-wrap gap-1">
          {w.retries > 0 && <MiniTag tone="warn">{w.retries} retr{w.retries === 1 ? "y" : "ies"}</MiniTag>}
          {w.saw429 && <MiniTag tone="warn">429</MiniTag>}
          {w.saw5xx && <MiniTag tone="bad">5xx</MiniTag>}
          {w.lostResponse && <MiniTag tone="bad">lost response</MiniTag>}
          {w.replayed && <MiniTag tone="accent">replayed</MiniTag>}
          {w.verifiedByRead && <MiniTag tone="ok">verified by read</MiniTag>}
        </span>
      </div>
      <p className="px-2.5 pt-1.5 text-[11.5px] text-ink-2">{writeHeadline(w)}</p>
      {!compact && (
        <ol className="mt-1 divide-y divide-line">
          {w.calls.map((c, i) => (
            <li key={c.id} className="flex gap-2 px-2.5 py-1.5">
              <span className="num mt-0.5 w-14 shrink-0 font-mono text-[10px] text-ink-3">
                {i === 0 ? formatClock(c.createdAt, true) : formatDelta(Date.parse(c.createdAt) - Date.parse(w.calls[i - 1].createdAt))}
              </span>
              <div className="min-w-0 flex-1">
                <CallLine p={c.payload} showKey={false} />
              </div>
            </li>
          ))}
          {w.events
            .filter((e) => e.type !== "tms_call" && e.type !== "tms_write")
            .map((e) => (
              <li key={e.id} className="px-2.5 py-1.5 text-[11px] text-ink-2">
                <Repeat className="mr-1 inline size-3" aria-hidden />
                {str(pick(e.payload, "note")) || (e.type.includes("dedup") ? "Same change again: matched the ledger, nothing sent" : e.type === "tms_write_unknown" ? "Out of time; the background job finishes it with the same key" : `${e.type.replace(/_/g, " ")} ${str(pick(e.payload, "code"))}`)}
              </li>
            ))}
        </ol>
      )}
      <div className="border-t border-line px-2.5 py-1">
        <KeyLine k={w.key} />
      </div>
    </div>
  );
}

type Item = { kind: "event"; e: TimelineEvent } | { kind: "write"; w: WriteGroup; first: TimelineEvent };

/** Write events fold into the card at the position of their first event. */
function toItems(events: TimelineEvent[]): Item[] {
  const groups = new Map(groupWrites(events).map((w) => [w.key, w]));
  const placed = new Set<string>();
  const out: Item[] = [];
  for (const e of events) {
    const key = WRITE_EVENT_TYPES.has(e.type) ? idemKey(e) : null;
    if (key && groups.has(key)) {
      if (!placed.has(key)) {
        placed.add(key);
        out.push({ kind: "write", w: groups.get(key)!, first: e });
      }
      continue;
    }
    out.push({ kind: "event", e });
  }
  return out;
}

export function Timeline({ events, highlightId }: { events: TimelineEvent[]; highlightId?: number | null }) {
  const [mode, setMode] = useState<"all" | "key">("all");
  const turns = useMemo(() => splitTurns(events), [events]);
  const started = events[0]?.createdAt ?? null;

  if (!events.length) return <p className="py-10 text-center text-[13px] text-ink-3">No events recorded yet.</p>;
  let prevAt: number | null = null;
  let prevDay: string | null = null;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">
          <span className="num">{events.length}</span> events · times in IST
        </p>
        <Segmented
          label="Timeline detail"
          size="xs"
          value={mode}
          onChange={setMode}
          options={[
            { value: "all", label: "Everything" },
            { value: "key", label: "Decisions + writes" },
          ]}
        />
      </div>
      <div className="space-y-4">
        {turns.map((t) => {
          const items = toItems(t.events).filter((it) => mode === "all" || it.kind === "write" || !describeEvent(it.e).minor);
          if (!items.length) return null;
          const head = t.events[0];
          return (
            <section key={t.index} aria-label={t.index === 0 ? "Before the first reply" : `Turn ${t.index}`}>
              <h3 className="sticky top-0 z-[2] -mx-1 mb-1.5 flex items-baseline justify-between bg-surface/95 px-1 py-1 text-[11px] font-semibold text-ink-3 backdrop-blur">
                <span>{t.index === 0 ? "NDR and opening" : `Turn ${t.index} · customer replied`}</span>
                {head && started && t.index > 0 && <span className="num font-mono font-normal">+{formatDelta(Date.parse(head.createdAt) - Date.parse(started)).slice(1)} from start</span>}
              </h3>
              <ol className="relative">
                {items.map((it, idx) => {
                  const first = it.kind === "write" ? it.first : it.e;
                  const at = Date.parse(first.createdAt);
                  const delta: number | null = prevAt === null ? null : at - prevAt;
                  const day = formatDay(first.createdAt);
                  const showDay = day !== prevDay;
                  prevAt = Date.parse(it.kind === "write" ? it.w.endedAt : it.e.createdAt);
                  prevDay = day;
                  const spec = it.kind === "event" ? describeEvent(it.e) : null;
                  const Icon = spec?.icon ?? ServerCog;
                  const tone: Tone = spec?.tone ?? (it.kind === "write" && (it.w.status === "succeeded" || it.w.status === "deduped") ? "ok" : "warn");
                  const last = idx === items.length - 1;
                  const lit = highlightId !== undefined && highlightId !== null && (it.kind === "write" ? it.w.events.some((e) => e.id === highlightId) : it.e.id === highlightId);
                  return (
                    <li key={it.kind === "write" ? `w-${it.w.key}` : it.e.id} className={clsx("relative flex gap-2.5 pb-3", lit && "rounded-md bg-accent-soft/70 ring-1 ring-accent-line")}>
                      {!last && <span className="absolute top-6 bottom-0 left-[11px] w-px bg-line" aria-hidden />}
                      <span className={clsx("relative z-[1] mt-0.5 flex shrink-0 items-center justify-center rounded-full ring-1", NODE[tone], spec?.minor ? "mx-[4px] size-4" : "size-6")}>
                        <Icon className={spec?.minor ? "size-2.5" : "size-3"} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        {showDay && <p className="mb-0.5 text-[10px] font-semibold text-ink-3">{day}</p>}
                        <div className="flex items-baseline justify-between gap-2">
                          <p className={clsx("min-w-0", spec?.minor ? "text-[12px] text-ink-3" : "text-[12.5px] font-medium text-ink")}>{spec ? spec.title : "Write-back to the TMS"}</p>
                          <span className="num shrink-0 font-mono text-[10px] text-ink-3" title={first.createdAt}>
                            {formatClock(first.createdAt, true)}
                            {delta !== null && delta > 0 && <span className="ml-1 opacity-70">{formatDelta(delta)}</span>}
                          </span>
                        </div>
                        {it.kind === "write" ? (
                          <div className="mt-1.5">
                            <WriteCard w={it.w} />
                          </div>
                        ) : (
                          spec?.detail && <div className="mt-0.5 text-[11.5px]">{spec.detail}</div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}

