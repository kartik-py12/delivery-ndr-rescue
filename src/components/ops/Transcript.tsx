"use client";

import { useEffect, useRef } from "react";
import clsx from "clsx";
import { Bot, Headset, UserRound } from "lucide-react";
import { detectScript, displayName, formatClock, formatDay } from "@/lib/ops/format";
import type { ChatMessage } from "@/lib/ops/types";
import { LangBadge } from "@/components/ui/primitives";

export interface PendingMessage {
  key: string;
  text: string;
  failed?: boolean;
}

export function Transcript({ messages, customerName, pending = [] }: { messages: ChatMessage[]; customerName: string; pending?: PendingMessage[] }) {
  const box = useRef<HTMLDivElement>(null);
  const count = messages.length + pending.length;
  const nearBottom = useRef(true);

  useEffect(() => {
    // Follow new messages only if the agent hasn't scrolled up to read history.
    // Scroll the panel itself; scrollIntoView would also scroll the page on phones.
    if (nearBottom.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count]);

  const dayBreaks = messages.map((m, i) => i === 0 || formatDay(m.createdAt) !== formatDay(messages[i - 1].createdAt));
  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      }}
      className="scrollbar-thin flex-1 space-y-3 overflow-y-auto bg-zinc-50/60 px-4 py-5 sm:px-6"
    >
      {messages.length === 0 && pending.length === 0 && <p className="py-10 text-center text-sm text-zinc-400">No messages yet.</p>}
      {messages.map((m, i) => {
        const day = formatDay(m.createdAt);
        const divider = dayBreaks[i];
        return (
          <div key={m.id}>
            {divider && (
              <div className="my-4 flex items-center gap-3 text-[11px] font-medium text-zinc-400">
                <span className="h-px flex-1 bg-zinc-200" />
                {day}
                <span className="h-px flex-1 bg-zinc-200" />
              </div>
            )}
            <Bubble m={m} customerName={customerName} />
          </div>
        );
      })}
      {pending.map((p) => (
        <div key={p.key} className="flex justify-end">
          <div className={clsx("max-w-[80%] rounded-2xl rounded-br-md px-3.5 py-2 text-sm text-white", p.failed ? "bg-rose-600" : "bg-zinc-900 opacity-70")}>
            <p className="whitespace-pre-wrap">{p.text}</p>
            <p className="mt-1 text-right text-[10px] text-white/70">{p.failed ? "Not sent" : "Sending…"}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Bubble({ m, customerName }: { m: ChatMessage; customerName: string }) {
  if (m.author === "system") {
    return (
      <div className="flex justify-center">
        <span className="rounded-full bg-white px-3 py-1 text-[11px] text-zinc-500 ring-1 ring-zinc-200">
          {m.text} · {formatClock(m.createdAt)}
        </span>
      </div>
    );
  }
  const customer = m.author === "customer";
  const ops = m.author === "ops";
  const indic = detectScript(m.text) !== "latin";
  const opsUser = typeof m.meta?.user === "string" ? displayName(m.meta.user) : null;
  return (
    <div className={clsx("fade-up flex items-end gap-2", customer ? "justify-start" : "justify-end")}>
      {customer && (
        <span className="mb-5 flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700">
          <UserRound className="size-3.5" />
        </span>
      )}
      <div className={clsx("flex max-w-[82%] flex-col", customer ? "items-start" : "items-end")}>
        <div
          className={clsx(
            "rounded-2xl px-3.5 py-2 text-sm shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
            customer && "rounded-bl-md bg-white text-zinc-900 ring-1 ring-zinc-200",
            m.author === "bot" && "rounded-br-md bg-emerald-50 text-zinc-900 ring-1 ring-emerald-100",
            ops && "rounded-br-md bg-zinc-900 text-white",
          )}
        >
          <p className={clsx("whitespace-pre-wrap break-words", indic && "indic")}>{m.text}</p>
        </div>
        <div className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-zinc-400">
          {customer ? (
            <span className="font-medium text-zinc-500">{customerName}</span>
          ) : ops ? (
            <span className="inline-flex items-center gap-1 font-medium text-zinc-600">
              <Headset className="size-3" /> {opsUser ? `${opsUser} · Dellivery desk` : "Dellivery desk"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
              <Bot className="size-3" /> Agent
              {typeof m.meta?.template === "string" && <span className="font-normal text-zinc-400">· {m.meta.template}</span>}
            </span>
          )}
          <span>{formatClock(m.createdAt)}</span>
          {m.language && <LangBadge lang={m.language} />}
        </div>
      </div>
      {!customer && (
        <span className={clsx("mb-5 flex size-7 shrink-0 items-center justify-center rounded-full", ops ? "bg-zinc-900 text-white" : "bg-emerald-100 text-emerald-700")}>
          {ops ? <Headset className="size-3.5" /> : <Bot className="size-3.5" />}
        </span>
      )}
    </div>
  );
}
