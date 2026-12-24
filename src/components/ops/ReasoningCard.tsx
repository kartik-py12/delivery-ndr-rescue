"use client";

// One card per customer turn, sitting between the customer's message and the agent's reply:
// what the agent understood, what it checked, what it read back and what it wrote to the TMS.
import { useState } from "react";
import clsx from "clsx";
import { ChevronRight, Sparkles } from "lucide-react";
import { formatDelta } from "@/lib/ops/format";
import { writeHeadline, type Turn } from "@/lib/ops/turns";
import { Dot } from "@/components/ui/primitives";
import { WriteCard } from "./Timeline";

export function ReasoningCard({ turn, defaultOpen }: { turn: Turn; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const headline = turn.steps[0]?.title ?? (turn.writes[0] ? `TMS write: ${writeHeadline(turn.writes[0])}` : "");
  const extra = turn.steps.length - 1 + turn.writes.length;
  const span = turn.startedAt && turn.endedAt ? Date.parse(turn.endedAt) - Date.parse(turn.startedAt) : null;
  const flagged = turn.steps.some((s) => s.tone === "bad" || s.tone === "warn") || turn.writes.some((w) => w.status !== "succeeded" && w.status !== "deduped");

  return (
    <div className={clsx("enter mx-auto w-full max-w-[560px] rounded-md border bg-surface/80 text-[12px]", flagged ? "border-warn-line" : "border-dashed border-line-strong")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-subtle/70"
      >
        <Sparkles className="size-3.5 shrink-0 text-accent-text" aria-hidden />
        <span className="shrink-0 font-medium text-ink-2">{turn.index === 0 ? "Opening" : "AI reasoning"}</span>
        <span className="min-w-0 flex-1 truncate text-ink">{headline}</span>
        {extra > 0 && <span className="num shrink-0 text-[11px] text-ink-3">+{extra}</span>}
        {span !== null && span > 0 && <span className="num hidden shrink-0 font-mono text-[10px] text-ink-3 sm:inline">{formatDelta(span).slice(1)}</span>}
        <ChevronRight className={clsx("size-3.5 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-2.5 py-2">
          <StepList steps={turn.steps.filter((s) => !AFTER_WRITE.has(s.kind))} />
          {turn.writes.map((w) => (
            <WriteCard key={w.key} w={w} compact />
          ))}
          <StepList steps={turn.steps.filter((s) => AFTER_WRITE.has(s.kind))} />
        </div>
      )}
    </div>
  );
}

// Outcomes of the turn read after the write that caused them.
const AFTER_WRITE = new Set(["write_failed", "resolved", "handoff", "opted_out", "closed_abuse", "reminder_sent"]);

const SOURCE_LABEL: Record<NonNullable<Turn["steps"][number]["source"]>, string> = { LLM: "read by the model", rules: "read by the rules" };

function StepList({ steps }: { steps: Turn["steps"] }) {
  if (!steps.length) return null;
  return (
    <ul className="space-y-1.5">
      {steps.map((s) => (
        <li key={`${s.id}-${s.kind}`} className="flex gap-2">
          <Dot tone={s.tone} className="mt-[6px]" />
          <div className="min-w-0 flex-1">
            <p className="text-ink">
              {s.title}
              {s.source && (
                <>
                  {/* A real space keeps "reschedule" and the badge apart in copied and spoken text. */}{" "}
                  <span
                    title={SOURCE_LABEL[s.source]}
                    className={clsx("ml-1 rounded px-1 py-px align-[1px] text-[10px] font-medium", s.source === "LLM" ? "bg-accent-soft text-accent-text" : "bg-subtle text-ink-3")}
                  >
                    <span aria-hidden>{s.source}</span>
                    <span className="sr-only">({SOURCE_LABEL[s.source]})</span>
                  </span>
                </>
              )}
            </p>
            {s.detail && <p className="text-[11px] text-ink-3">{s.detail}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
