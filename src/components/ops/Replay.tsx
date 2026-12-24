"use client";

// Steps through the shipment's event log one event at a time, with the chat as the customer saw it
// at that moment, so anyone can audit exactly what happened and in which order.
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronFirst, ChevronLast, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { formatClock, formatDelta, formatStamp } from "@/lib/ops/format";
import type { ChatMessage, TimelineEvent } from "@/lib/ops/types";
import { Segmented } from "@/components/ui/primitives";
import { describeEvent } from "./Timeline";

const NODE = {
  neutral: "bg-subtle text-ink-3",
  accent: "bg-accent-soft text-accent-text",
  ok: "bg-ok-soft text-ok-text",
  warn: "bg-warn-soft text-warn-text",
  bad: "bg-bad-soft text-bad-text",
} as const;

function stageAt(events: TimelineEvent[], upto: number): { text: string; tone: keyof typeof NODE } {
  let stage: { text: string; tone: keyof typeof NODE } = { text: "Waiting for the customer", tone: "neutral" };
  for (let i = 0; i <= upto && i < events.length; i++) {
    const e = events[i];
    const kind = e.type === "decision" ? String(e.payload.kind ?? "") : e.type;
    if (kind === "confirmation_requested") stage = { text: "Read back; waiting for yes", tone: "accent" };
    else if (e.type === "tms_call" && e.payload.method !== "GET") stage = { text: "Writing to the TMS", tone: "accent" };
    else if (e.type === "tms_write") stage = { text: "TMS write confirmed", tone: "ok" };
    else if (e.type === "resolved") stage = { text: "Resolved", tone: "ok" };
    else if (e.type === "handoff") stage = { text: "Handed to the desk", tone: "warn" };
    else if (e.type === "takeover") stage = { text: "Desk agent in charge", tone: "warn" };
    else if (e.type === "release") stage = { text: "Back with the bot", tone: "accent" };
    else if (kind === "opt_out" || kind === "opted_out") stage = { text: "Opted out", tone: "bad" };
  }
  return stage;
}

export function Replay({ events, messages }: { events: TimelineEvent[]; messages: ChatMessage[] }) {
  const n = events.length;
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<"1" | "4">("1");
  const current = events[Math.min(idx, n - 1)];
  const atEnd = idx >= n - 1;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setIdx((i) => {
        if (i >= n - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, speed === "4" ? 260 : 1000);
    return () => clearInterval(t);
  }, [playing, speed, n]);

  const turnMarks = useMemo(() => events.map((e, i) => (e.type === "message_in" ? i : -1)).filter((i) => i >= 0), [events]);
  const writeMarks = useMemo(() => events.map((e, i) => (e.type === "tms_write" || e.type === "tms_write_deduped" ? i : -1)).filter((i) => i >= 0), [events]);

  if (!n || !current) return <p className="py-10 text-center text-[13px] text-ink-3">Nothing to replay yet.</p>;

  const spec = describeEvent(current);
  const Icon = spec.icon;
  const at = Date.parse(current.createdAt);
  const prev = idx > 0 ? Date.parse(events[idx - 1].createdAt) : null;
  const visible = messages.filter((m) => Date.parse(m.createdAt) <= at).slice(-6);
  const stage = stageAt(events, idx);
  const pct = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 0);

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-line bg-subtle/50 p-3">
        <div className="flex flex-wrap items-center gap-1">
          <IconButton label="First event" onClick={() => (setPlaying(false), setIdx(0))} disabled={idx === 0}>
            <ChevronFirst className="size-4" />
          </IconButton>
          <IconButton label="Previous event" onClick={() => (setPlaying(false), setIdx((i) => Math.max(0, i - 1)))} disabled={idx === 0}>
            <SkipBack className="size-3.5" />
          </IconButton>
          <button
            type="button"
            onClick={() => {
              if (atEnd) setIdx(0);
              setPlaying((p) => !p);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-ink px-3 text-[12px] font-medium text-canvas hover:opacity-90"
            aria-label={playing ? "Pause replay" : "Play replay"}
          >
            {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {playing ? "Pause" : atEnd ? "Replay" : "Play"}
          </button>
          <IconButton label="Next event" onClick={() => (setPlaying(false), setIdx((i) => Math.min(n - 1, i + 1)))} disabled={atEnd}>
            <SkipForward className="size-3.5" />
          </IconButton>
          <IconButton label="Last event" onClick={() => (setPlaying(false), setIdx(n - 1))} disabled={atEnd}>
            <ChevronLast className="size-4" />
          </IconButton>
          <Segmented
            className="ml-auto"
            label="Replay speed"
            size="xs"
            value={speed}
            onChange={setSpeed}
            options={[
              { value: "1", label: "1×" },
              { value: "4", label: "4×" },
            ]}
          />
        </div>
        <div className="relative mt-3">
          <input
            type="range"
            min={0}
            max={n - 1}
            value={idx}
            onChange={(e) => {
              setPlaying(false);
              setIdx(Number(e.target.value));
            }}
            aria-label="Scrub through events"
            aria-valuetext={`Event ${idx + 1} of ${n}: ${spec.title}`}
            className="w-full accent-[var(--accent)]"
          />
          {/* Turn starts (ticks) and confirmed writes (dots) along the track; position only, the list below carries the meaning. */}
          <div className="pointer-events-none relative mx-[7px] h-2" aria-hidden>
            {turnMarks.map((i) => (
              <span key={`t${i}`} className="absolute top-0 h-2 w-px bg-ink-3" style={{ left: `${pct(i)}%` }} />
            ))}
            {writeMarks.map((i) => (
              <span key={`w${i}`} className="absolute top-0.5 size-1.5 -translate-x-1/2 rounded-full bg-ok" style={{ left: `${pct(i)}%` }} />
            ))}
          </div>
        </div>
        <p className="num mt-1 flex flex-wrap justify-between gap-2 font-mono text-[11px] text-ink-3">
          <span>
            event {idx + 1} / {n}
          </span>
          <span>
            {formatStamp(current.createdAt)} IST{prev !== null && at - prev > 0 ? ` · ${formatDelta(at - prev)}` : ""}
          </span>
        </p>
      </div>

      <div className="flex gap-3 rounded-md border border-line p-3" aria-live="polite">
        <span className={clsx("flex size-8 shrink-0 items-center justify-center rounded-md", NODE[spec.tone])}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{spec.title}</p>
          {spec.detail && <div className="mt-1 text-[11.5px]">{spec.detail}</div>}
          <p className={clsx("mt-2 inline-flex rounded px-1.5 py-px text-[11px] font-medium", NODE[stage.tone])}>Stage: {stage.text}</p>
        </div>
      </div>

      <div>
        <h3 className="mb-1.5 text-[11px] font-semibold text-ink-3">The chat at this moment</h3>
        {visible.length === 0 ? (
          <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-[12px] text-ink-3">No messages yet at this point.</p>
        ) : (
          <ol className="space-y-1.5 rounded-md bg-subtle/60 p-2.5">
            {visible.map((m) => (
              <li key={m.id} className={clsx("flex", m.author === "customer" ? "justify-start" : "justify-end")}>
                <span
                  className={clsx(
                    "max-w-[86%] rounded-lg px-2.5 py-1.5 text-[12px] leading-snug",
                    m.author === "customer" ? "border border-line bg-surface" : m.author === "ops" ? "bg-ink text-canvas" : "bg-accent-soft",
                  )}
                >
                  <span className="line-clamp-3">{m.text}</span>
                  <span className="num mt-0.5 block text-right font-mono text-[9.5px] opacity-60">{formatClock(m.createdAt, true)}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className="flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-30">
      {children}
    </button>
  );
}
