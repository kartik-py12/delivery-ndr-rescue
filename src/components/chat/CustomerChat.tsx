"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowLeft, BadgeCheck, CheckCheck, Clock, Lock, MoreVertical, SendHorizontal, Smile } from "lucide-react";
import { detectScript, formatClock, formatDay } from "@/lib/ops/format";

export interface ChatMsg {
  id: number;
  author: string;
  text: string;
  created_at: string;
}
interface ChatConvo {
  brand: string;
  status: string;
  language: string | null;
}
interface Pending {
  key: string;
  text: string;
  failed?: boolean;
}

const CHIPS: Record<string, string[]> = {
  en: ["Yes, correct", "Tomorrow evening", "Change my address", "I'll pay online"],
  hinglish: ["Haan sahi hai", "Kal shaam", "Address change karna hai", "Online pay karunga"],
  hi: ["हाँ, सही है", "कल शाम", "पता बदलना है", "ऑनलाइन भुगतान करूँगा"],
  ta: ["ஆம், சரி", "நாளை மாலை", "முகவரி மாற்ற வேண்டும்", "ஆன்லைனில் செலுத்துகிறேன்"],
};

const PLACEHOLDER: Record<string, string> = { en: "Message", hinglish: "Message likhiye", hi: "संदेश लिखें", ta: "செய்தி" };

export function CustomerChat({ token, initial }: { token: string; initial: { conversation: ChatConvo; messages: ChatMsg[] } }) {
  const [convo, setConvo] = useState(initial.conversation);
  const [messages, setMessages] = useState<ChatMsg[]>(initial.messages);
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastId = useRef(initial.messages.at(-1)?.id ?? 0);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pendingSeq = useRef(0);

  const merge = useCallback((incoming: ChatMsg[]) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const next = [...prev, ...incoming.filter((m) => !seen.has(m.id))].sort((a, b) => a.id - b.id);
      lastId.current = next.at(-1)?.id ?? lastId.current;
      return next;
    });
  }, []);

  // Poll so desk replies and bot follow-ups show up without a refresh.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/chat/${encodeURIComponent(token)}?after=${lastId.current}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { conversation: ChatConvo; messages: ChatMsg[] };
        if (stopped) return;
        setConvo(data.conversation);
        merge(data.messages);
      } catch {
        /* offline for a moment; the next tick retries */
      }
    };
    const t = setInterval(tick, 2000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [token, merge]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pending.length, waiting]);

  async function send(value: string) {
    const body = value.trim();
    if (!body || waiting) return;
    const key = `p${++pendingSeq.current}`;
    setPending((p) => [...p, { key, text: body }]);
    setText("");
    setWaiting(true);
    setError(null);
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: body, after: lastId.current }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { message?: string }).message ?? "Message not sent");
      const d = data as { conversation: ChatConvo; messages: ChatMsg[] };
      setConvo(d.conversation);
      merge(d.messages);
      setPending((p) => p.filter((x) => x.key !== key));
    } catch (e) {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: true } : x)));
      setError(e instanceof Error ? e.message : "Message not sent");
    } finally {
      setWaiting(false);
      input.current?.focus();
    }
  }

  const lang = convo.language ?? "en";
  const closed = convo.status === "closed";
  const optedOut = convo.status === "opted_out";
  const disabled = closed || optedOut;
  const lastMsg = messages.at(-1);
  const showChips = !disabled && !waiting && lastMsg && lastMsg.author !== "customer" && !text;
  // Blue ticks once anyone on the business side has answered after the customer's message.
  const lastBusinessId = [...messages].reverse().find((m) => m.author !== "customer")?.id ?? 0;

  // Day dividers are derived up front so rendering stays pure.
  const dayBreaks = messages.map((m, i) => i === 0 || formatDay(m.created_at) !== formatDay(messages[i - 1].created_at));
  return (
    <div className="font-chat flex h-dvh flex-col bg-zinc-200 sm:items-center sm:justify-center sm:p-6">
      <div className="flex h-full w-full flex-col overflow-hidden bg-white sm:h-[min(860px,100%)] sm:max-w-[440px] sm:rounded-[28px] sm:shadow-2xl sm:ring-1 sm:ring-black/10">
        {/* Header */}
        <header className="flex items-center gap-2.5 bg-wa-header px-2.5 py-2 text-white">
          <ArrowLeft className="size-5 opacity-90" aria-hidden />
          <span className="flex size-10 items-center justify-center rounded-full bg-white/15 text-base font-semibold">{convo.brand.charAt(0)}</span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="flex items-center gap-1 truncate text-[15px] font-semibold">
              {convo.brand}
              <BadgeCheck className="size-4 shrink-0 fill-wa-green text-wa-header" aria-label="Verified business" />
            </p>
            <p className="truncate text-xs text-white/80">{waiting ? "typing…" : `Delivery help by Dellivery · online`}</p>
          </div>
          <MoreVertical className="size-5 opacity-90" aria-hidden />
        </header>

        {/* Messages */}
        <div ref={scroller} className="wa-wallpaper scrollbar-thin flex-1 overflow-y-auto px-3 py-3">
          <div className="mx-auto mb-3 max-w-[92%] rounded-lg bg-[#fff5c4] px-3 py-2 text-center text-[11.5px] leading-snug text-zinc-700 shadow-sm">
            <Lock className="mr-1 inline size-3" />
            You&apos;re chatting with Dellivery&apos;s automated assistant about your {convo.brand} delivery. This chat is recorded; a person from our desk can join if needed.
          </div>
          {messages.map((m, i) => {
            const day = formatDay(m.created_at);
            const showDay = dayBreaks[i];
            const prev = messages[i - 1];
            const grouped = !showDay && prev && side(prev.author) === side(m.author) && prev.author !== "system";
            return (
              <div key={m.id}>
                {showDay && (
                  <div className="my-2 flex justify-center">
                    <span className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-zinc-600 shadow-sm">{day}</span>
                  </div>
                )}
                <Bubble m={m} tail={!grouped} read={m.id < lastBusinessId} />
              </div>
            );
          })}
          {pending.map((p) => (
            <div key={p.key} className="mt-1 flex justify-end">
              <div className={clsx("relative max-w-[82%] rounded-lg rounded-tr-none px-2.5 pb-1.5 pt-1.5 text-[14.5px] shadow-sm", p.failed ? "bg-rose-100" : "bg-wa-out")}>
                <Tail side="right" className={p.failed ? "text-rose-100" : "text-wa-out"} />
                <span className={clsx("whitespace-pre-wrap break-words", detectScript(p.text) !== "latin" && "indic")}>{p.text}</span>
                <span className="float-right ml-2 mt-1.5 inline-flex items-center gap-0.5 text-[10.5px] text-zinc-500">
                  {p.failed ? <span className="text-rose-600">Not sent</span> : <Clock className="size-3" />}
                </span>
              </div>
            </div>
          ))}
          {waiting && (
            <div className="mt-2 flex justify-start">
              <div className="relative rounded-lg rounded-tl-none bg-white px-3.5 py-3 shadow-sm">
                <Tail side="left" className="text-white" />
                <span className="flex gap-1" aria-label="typing">
                  <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
                  <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
                  <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="bg-[#f0f2f5] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5">
          {error && <p className="mb-1.5 rounded-md bg-rose-50 px-3 py-1.5 text-center text-xs text-rose-700">{error}</p>}
          {disabled ? (
            <p className="rounded-lg bg-white px-3 py-3 text-center text-[13px] text-zinc-600">
              {optedOut ? "You've opted out of messages for this order. We won't message you again." : "This chat has ended. Thank you!"}
            </p>
          ) : (
            <>
              {showChips && (
                <div className="scrollbar-thin -mx-1 mb-1.5 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
                  {(CHIPS[lang] ?? CHIPS.en).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => void send(c)}
                      className={clsx("shrink-0 rounded-full border border-wa-teal/30 bg-white px-3 py-1.5 text-[13px] text-wa-teal shadow-sm active:bg-emerald-50", detectScript(c) !== "latin" && "indic py-1")}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="flex items-end gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(text);
                }}
              >
                <div className="flex min-h-11 flex-1 items-end gap-2 rounded-3xl bg-white px-3 py-2.5 shadow-sm">
                  <Smile className="mb-px size-5 shrink-0 text-zinc-500" aria-hidden />
                  <textarea
                    ref={input}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send(text);
                      }
                    }}
                    rows={1}
                    maxLength={1000}
                    placeholder={PLACEHOLDER[lang] ?? PLACEHOLDER.en}
                    aria-label="Type a message"
                    className="max-h-28 flex-1 resize-none bg-transparent text-[15px] leading-6 outline-none placeholder:text-zinc-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!text.trim() || waiting}
                  className="flex size-11 shrink-0 items-center justify-center rounded-full bg-wa-teal text-white shadow-sm transition-opacity disabled:opacity-60"
                  aria-label="Send"
                >
                  <SendHorizontal className="size-5" />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const side = (author: string) => (author === "customer" ? "right" : author === "system" ? "center" : "left");

function Tail({ side: s, className }: { side: "left" | "right"; className?: string }) {
  return (
    <svg viewBox="0 0 8 13" className={clsx("absolute top-0 h-[13px] w-2", s === "right" ? "-right-2" : "-left-2", className)} aria-hidden>
      {s === "right" ? <path d="M0 0h8L0 13z" fill="currentColor" /> : <path d="M8 0H0l8 13z" fill="currentColor" />}
    </svg>
  );
}

function Bubble({ m, tail, read }: { m: ChatMsg; tail: boolean; read: boolean }) {
  if (m.author === "system") {
    return (
      <div className="my-2 flex justify-center">
        <span className="rounded-md bg-white/90 px-2.5 py-1 text-center text-[11.5px] text-zinc-600 shadow-sm">{m.text}</span>
      </div>
    );
  }
  const mine = m.author === "customer";
  const indic = detectScript(m.text) !== "latin";
  return (
    <div className={clsx("fade-up flex", mine ? "justify-end" : "justify-start", tail ? "mt-2" : "mt-0.5")}>
      <div
        className={clsx(
          "relative max-w-[82%] rounded-lg px-2.5 pb-1.5 pt-1.5 text-[14.5px] text-zinc-900 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)]",
          mine ? "bg-wa-out" : "bg-white",
          tail && (mine ? "rounded-tr-none" : "rounded-tl-none"),
        )}
      >
        {tail && <Tail side={mine ? "right" : "left"} className={mine ? "text-wa-out" : "text-white"} />}
        {m.author === "ops" && tail && <p className="mb-0.5 text-[12.5px] font-semibold text-wa-teal">Dellivery desk</p>}
        <span className={clsx("whitespace-pre-wrap break-words", indic && "indic")}>{m.text}</span>
        <span className="float-right ml-2 mt-1.5 inline-flex translate-y-0.5 items-center gap-0.5 text-[10.5px] leading-none text-zinc-500">
          {formatClock(m.created_at)}
          {mine && <CheckCheck className={clsx("size-3.5", read ? "text-wa-tick" : "text-zinc-400")} />}
        </span>
      </div>
    </div>
  );
}
