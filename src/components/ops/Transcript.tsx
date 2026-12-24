"use client";

import { useEffect, useMemo, useRef } from "react";
import clsx from "clsx";
import { Bot, Headset, Phone, UserRound } from "lucide-react";
import { detectScript, displayName, formatClock, formatDay } from "@/lib/ops/format";
import { splitTurns, turnHasReasoning } from "@/lib/ops/turns";
import type { ChatMessage, TimelineEvent } from "@/lib/ops/types";
import { Linkify } from "@/components/ui/Linkify";
import { ReasoningCard } from "./ReasoningCard";

export interface PendingMessage {
  key: string;
  text: string;
  failed?: boolean;
}

/**
 * The desk's view of the chat. With `showReasoning`, each customer message is followed by the
 * agent's reasoning card for that turn (built from the shipment's event log).
 */
export function Transcript({
  messages,
  events,
  customerName,
  lang,
  pending = [],
  showReasoning = true,
}: {
  messages: ChatMessage[];
  events: TimelineEvent[];
  customerName: string;
  lang?: string | null;
  pending?: PendingMessage[];
  showReasoning?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  // Only messages that arrive after the first render animate in; history appears at rest.
  const firstMaxId = useRef(messages.at(-1)?.id ?? 0);
  const count = messages.length + pending.length;
  const turns = useMemo(() => splitTurns(events, lang), [events, lang]);
  const lastReasoned = [...turns].reverse().find(turnHasReasoning)?.index ?? -1;

  useEffect(() => {
    // Follow new messages only if the agent hasn't scrolled up to read history; scroll the panel
    // itself, since scrollIntoView would also scroll the page on phones.
    if (nearBottom.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, showReasoning, turns.length]);

  let customerSeen = 0;
  const card = (i: number) => {
    const t = turns[i];
    if (!showReasoning || !t || !turnHasReasoning(t)) return null;
    return (
      <div className="py-1">
        <ReasoningCard key={`${t.index}-${t.events.length}`} turn={t} defaultOpen={t.index === lastReasoned} />
      </div>
    );
  };

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      }}
      className="scrollbar-thin flex-1 space-y-2.5 overflow-y-auto px-4 py-5 sm:px-6"
      role="log"
      aria-label="Conversation transcript"
      aria-live="polite"
    >
      {messages.length === 0 && pending.length === 0 && <p className="py-10 text-center text-[13px] text-ink-3">No messages yet.</p>}
      {card(0)}
      {messages.map((m, i) => {
        const day = formatDay(m.createdAt);
        const divider = i === 0 || day !== formatDay(messages[i - 1].createdAt);
        const isCustomer = m.author === "customer";
        if (isCustomer) customerSeen++;
        return (
          <div key={m.id}>
            {divider && (
              <div className="my-3 flex items-center gap-3 text-[11px] font-medium text-ink-3">
                <span className="h-px flex-1 bg-line" />
                {day}
                <span className="h-px flex-1 bg-line" />
              </div>
            )}
            <Bubble m={m} customerName={customerName} fresh={m.id > firstMaxId.current} />
            {isCustomer && card(customerSeen)}
          </div>
        );
      })}
      {pending.map((p) => (
        <div key={p.key} className="flex justify-end">
          <div className={clsx("max-w-[78%] rounded-xl rounded-br-sm px-3 py-2 text-sm", p.failed ? "bg-bad-soft text-bad-text" : "bg-ink text-canvas opacity-70")}>
            <p className="whitespace-pre-wrap">{p.text}</p>
            <p className="mt-1 text-right text-[10px] opacity-70">{p.failed ? "Not sent" : "Sending…"}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Bubble({ m, customerName, fresh }: { m: ChatMessage; customerName: string; fresh: boolean }) {
  if (m.author === "system") {
    return (
      <div className="flex justify-center">
        <span className="rounded-full border border-line bg-surface px-3 py-1 text-[11px] text-ink-3">
          {m.text} · {formatClock(m.createdAt)}
        </span>
      </div>
    );
  }
  const customer = m.author === "customer";
  const ops = m.author === "ops";
  const voice = m.meta?.channel === "voice";
  const indic = detectScript(m.text) !== "latin";
  const opsUser = typeof m.meta?.user === "string" ? displayName(m.meta.user) : null;
  const turnMs = typeof m.meta?.turn_ms === "number" ? m.meta.turn_ms : null;
  return (
    <div className={clsx("flex items-end gap-2", customer ? "justify-start" : "justify-end", fresh && "enter")}>
      {customer && (
        <span className="mb-5 flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-ink-3 ring-1 ring-line" aria-hidden>
          {voice ? <Phone className="size-3" /> : <UserRound className="size-3" />}
        </span>
      )}
      <div className={clsx("flex max-w-[78%] flex-col", customer ? "items-start" : "items-end")}>
        <div
          className={clsx(
            "rounded-xl px-3 py-2 text-[13.5px] leading-relaxed",
            customer && "rounded-bl-sm border border-line bg-surface text-ink",
            m.author === "bot" && "rounded-br-sm bg-accent-soft text-ink ring-1 ring-accent-line ring-inset",
            ops && "rounded-br-sm bg-ink text-canvas",
          )}
        >
          <p className={clsx("break-words whitespace-pre-wrap", indic && "indic")}>
            {customer ? m.text : <Linkify text={m.text} className={clsx("break-all underline underline-offset-2", m.author === "bot" && "text-accent-text")} />}
          </p>
        </div>
        <div className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-ink-3">
          {customer ? (
            <span className="font-medium text-ink-2">
              {customerName}
              {voice && " · on a call"}
            </span>
          ) : ops ? (
            <span className="inline-flex items-center gap-1 font-medium text-ink-2">
              <Headset className="size-3" aria-hidden /> {opsUser ? `${opsUser}, Dellivery desk` : "Dellivery desk"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-accent-text">
              <Bot className="size-3" aria-hidden /> Agent
              {typeof m.meta?.template === "string" && <span className="font-normal text-ink-3">· {m.meta.template}</span>}
            </span>
          )}
          <span className="num font-mono">{formatClock(m.createdAt, true)}</span>
          {turnMs !== null && <span className="num font-mono">· replied in {(turnMs / 1000).toFixed(1)}s</span>}
        </div>
      </div>
    </div>
  );
}
