"use client";

// The customer's side: a WhatsApp-like chat (original wallpaper and chrome, always light), with
// localised quick replies, ticks, a typing indicator and the automation + recording notice.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import clsx from "clsx";
import { BadgeCheck, CheckCheck, ChevronLeft, Clock, Info, Phone, SendHorizontal } from "lucide-react";
import { detectScript, formatClock, formatDay } from "@/lib/ops/format";
import { Linkify } from "@/components/ui/Linkify";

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
  /** Last message id when it was sent: the server's copy of it lands after this. */
  after: number;
  failed?: boolean;
}
export interface ScriptedReply {
  text: string;
  tag?: string;
}

const CHIPS: Record<string, string[]> = {
  en: ["Yes, that's right", "Tomorrow evening", "Change my address", "I'll pay online"],
  hinglish: ["Haan sahi hai", "Kal shaam", "Address change karna hai", "Online pay karunga"],
  hi: ["हाँ, सही है", "कल शाम", "पता बदलना है", "ऑनलाइन भुगतान करूँगा"],
  ta: ["ஆம், சரி", "நாளை மாலை", "முகவரி மாற்ற வேண்டும்", "ஆன்லைனில் செலுத்துகிறேன்"],
};

// Resolved, handed to the desk, opted out or gone quiet: nothing left for a quick reply to answer.
const FINISHED_STATUSES = new Set(["resolved", "closed", "opted_out", "handed_off", "no_reply"]);

const COPY: Record<string, { placeholder: string; notice: string; optedOut: string; closed: string; call: string; online: string; typing: string }> = {
  en: {
    placeholder: "Message",
    notice: "Automated assistant for Dellivery. A person can take over anytime. This chat is recorded.",
    optedOut: "You've opted out. We won't message you about this order again.",
    closed: "This chat has ended. Thank you!",
    call: "Call me instead",
    online: "Delivery help · online",
    typing: "typing…",
  },
  hinglish: {
    placeholder: "Message likhiye",
    notice: "Dellivery ka automated assistant. Koi bhi samay ek insaan baat sambhal sakta hai. Yeh chat record hoti hai.",
    optedOut: "Aapne opt out kar liya hai. Is order ke liye hum dobara message nahi karenge.",
    closed: "Yeh chat khatam ho gayi. Shukriya!",
    call: "Call kar lijiye",
    online: "Delivery help · online",
    typing: "typing…",
  },
  hi: {
    placeholder: "संदेश लिखें",
    notice: "Dellivery का स्वचालित सहायक। कोई व्यक्ति कभी भी बातचीत संभाल सकता है। यह चैट रिकॉर्ड होती है।",
    optedOut: "आपने ऑप्ट आउट कर लिया है। इस ऑर्डर के लिए हम दोबारा संदेश नहीं भेजेंगे।",
    closed: "यह चैट समाप्त हो गई है। धन्यवाद!",
    call: "मुझे कॉल करें",
    online: "डिलीवरी सहायता · ऑनलाइन",
    typing: "लिख रहे हैं…",
  },
  ta: {
    placeholder: "செய்தி",
    notice: "Dellivery-யின் தானியங்கி உதவியாளர். எப்போது வேண்டுமானாலும் ஒருவர் உரையாடலை ஏற்கலாம். இந்த உரையாடல் பதிவு செய்யப்படுகிறது.",
    optedOut: "நீங்கள் விலகிவிட்டீர்கள். இந்த ஆர்டர் குறித்து மீண்டும் செய்தி அனுப்ப மாட்டோம்.",
    closed: "இந்த உரையாடல் முடிந்தது. நன்றி!",
    call: "அழையுங்கள்",
    online: "டெலிவரி உதவி · ஆன்லைன்",
    typing: "தட்டச்சு செய்கிறது…",
  },
};

export function CustomerChat({
  token,
  initial,
  embedded,
  voiceEnabled,
  scripted,
  footer,
}: {
  token: string;
  initial: { conversation: ChatConvo; messages: ChatMsg[] };
  /** Judge mode: render as a phone inside the split view instead of a full page. */
  embedded?: boolean;
  voiceEnabled?: boolean;
  /** Judge mode: pre-written replies to try, sent as the customer. */
  scripted?: { title: string; replies: ScriptedReply[] }[];
  footer?: ReactNode;
}) {
  const [convo, setConvo] = useState(initial.conversation);
  const [messages, setMessages] = useState<ChatMsg[]>(initial.messages);
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastId = useRef(initial.messages.at(-1)?.id ?? 0);
  const firstMaxId = useRef(initial.messages.at(-1)?.id ?? 0);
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

  // Poll so desk replies, reminders and bot follow-ups show up without a refresh.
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

  // Grow the box with what's typed (up to about five lines, then it scrolls), so a long message stays
  // visible while it's written instead of scrolling its first line out of sight.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [text]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pending.length, waiting]);

  async function send(value: string) {
    const body = value.trim();
    if (!body || waiting) return;
    const key = `p${++pendingSeq.current}`;
    setPending((p) => [...p, { key, text: body, after: lastId.current }]);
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
      input.current?.focus({ preventScroll: true });
    }
  }

  const lang = convo.language ?? "en";
  const copy = COPY[lang] ?? COPY.en;
  const closed = convo.status === "closed";
  const optedOut = convo.status === "opted_out";
  const disabled = closed || optedOut;
  const lastMsg = messages.at(-1);
  // Quick replies only make sense while the bot is still collecting an answer.
  const finished = FINISHED_STATUSES.has(convo.status);
  const showChips = !disabled && !finished && !waiting && !!lastMsg && lastMsg.author !== "customer" && !text;
  // Blue ticks once anyone on the business side has answered after the customer's message.
  const lastBusinessId = [...messages].reverse().find((m) => m.author !== "customer")?.id ?? 0;
  // The poll can bring the server's copy of a message before its POST returns; show it once.
  const shownPending = pending.filter((p) => p.failed || !messages.some((m) => m.author === "customer" && m.id > p.after && m.text.trim() === p.text));
  const dayBreaks = messages.map((m, i) => i === 0 || formatDay(m.created_at) !== formatDay(messages[i - 1].created_at));

  const phone = (
    <div
      className={clsx(
        "font-chat flex flex-col overflow-hidden bg-white text-zinc-900",
        embedded ? "h-full rounded-[22px] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_20px_50px_-20px_rgba(0,0,0,0.35)]" : "h-full w-full sm:h-[min(860px,100%)] sm:max-w-[430px] sm:rounded-[26px] sm:shadow-2xl sm:ring-1 sm:ring-black/10",
      )}
    >
      {/* Header */}
      <header className="flex items-center gap-2 bg-wa-header px-2 py-2 text-white">
        <ChevronLeft className="size-5 opacity-80" aria-hidden />
        <span className="flex size-9 items-center justify-center rounded-full bg-white/15 text-sm font-semibold" aria-hidden>
          {convo.brand.charAt(0)}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="flex items-center gap-1 truncate text-[15px] font-semibold">
            {convo.brand}
            <BadgeCheck className="size-4 shrink-0 fill-wa-green text-wa-header" aria-label="Verified business" />
          </p>
          <p className="truncate text-[11.5px] text-white/80">{waiting ? copy.typing : `${copy.online} · Dellivery`}</p>
        </div>
        {voiceEnabled && !disabled && (
          <Link href={`/call/${encodeURIComponent(token)}`} className="flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-2.5 text-[12px] font-medium hover:bg-white/25" aria-label={copy.call}>
            <Phone className="size-3.5" aria-hidden />
            <span className={clsx(embedded ? "hidden xl:inline" : "hidden sm:inline", detectScript(copy.call) !== "latin" && "indic")}>{copy.call}</span>
          </Link>
        )}
      </header>

      {/* Messages */}
      <div ref={scroller} className="wa-wallpaper scrollbar-thin flex-1 overflow-y-auto px-3 py-3" role="log" aria-label="Chat messages" aria-live="polite">
        <p className={clsx("mx-auto mb-3 flex max-w-[94%] items-start gap-1.5 rounded-lg bg-[#fff3c2] px-3 py-2 text-[11.5px] leading-snug text-zinc-700 shadow-sm", lang !== "en" && lang !== "hinglish" && "indic")}>
          <Info className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{copy.notice}</span>
        </p>
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const grouped = !dayBreaks[i] && prev && side(prev.author) === side(m.author) && prev.author !== "system";
          return (
            <div key={m.id}>
              {dayBreaks[i] && (
                <div className="my-2 flex justify-center">
                  <span className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-zinc-600 shadow-sm">{formatDay(m.created_at)}</span>
                </div>
              )}
              <Bubble m={m} tail={!grouped} read={m.id < lastBusinessId} fresh={m.id > firstMaxId.current} />
            </div>
          );
        })}
        {shownPending.map((p) => (
          <div key={p.key} className="mt-1 flex justify-end">
            <div className={clsx("relative max-w-[82%] rounded-lg rounded-tr-none px-2.5 pt-1.5 pb-1.5 text-[14.5px] shadow-sm", p.failed ? "bg-rose-100" : "bg-wa-out")}>
              <Tail side="right" className={p.failed ? "text-rose-100" : "text-wa-out"} />
              <span className={clsx("break-words whitespace-pre-wrap", detectScript(p.text) !== "latin" && "indic")}>{p.text}</span>
              <span className="float-right mt-1.5 ml-2 inline-flex items-center gap-0.5 text-[10.5px] text-zinc-500">
                {p.failed ? <span className="text-rose-600">Not sent</span> : <Clock className="size-3" aria-label="sending" />}
              </span>
            </div>
          </div>
        ))}
        {waiting && (
          <div className="mt-2 flex justify-start">
            <div className="relative rounded-lg rounded-tl-none bg-white px-3.5 py-3 shadow-sm">
              <Tail side="left" className="text-white" />
              <span className="flex gap-1" aria-label={copy.typing}>
                <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
                <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
                <span className="typing-dot size-1.5 rounded-full bg-zinc-400" />
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="bg-[#f0f2f5] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {error && <p className="mb-1.5 rounded-md bg-rose-50 px-3 py-1.5 text-center text-xs text-rose-700">{error}</p>}
        {disabled ? (
          <p className={clsx("rounded-lg bg-white px-3 py-3 text-center text-[13px] text-zinc-600", lang !== "en" && lang !== "hinglish" && "indic")}>{optedOut ? copy.optedOut : copy.closed}</p>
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
              <div className="flex min-h-11 flex-1 items-end rounded-3xl bg-white px-4 py-2.5 shadow-sm">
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
                  placeholder={copy.placeholder}
                  aria-label="Type a message"
                  enterKeyHint="send"
                  className="max-h-[136px] flex-1 resize-none overflow-y-auto bg-transparent text-[15px] leading-6 outline-none placeholder:text-zinc-400"
                />
              </div>
              <button
                type="submit"
                disabled={!text.trim() || waiting}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-wa-teal text-white shadow-sm transition-opacity focus-visible:outline-wa-teal disabled:opacity-60"
                aria-label="Send"
              >
                <SendHorizontal className="size-5" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );

  if (!embedded) {
    return <div className="flex h-dvh flex-col bg-[#dfe3e6] sm:items-center sm:justify-center sm:p-6">{phone}</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="min-h-0 flex-1">{phone}</div>
      {scripted && !disabled && (
        <section aria-label="Try a reply" className="rounded-lg border border-line bg-surface p-3">
          {scripted.map((g) => (
            <div key={g.title} className="mb-2 last:mb-0">
              <p className="mb-1.5 text-[11px] font-medium text-ink-3">{g.title}</p>
              <div className="flex flex-wrap gap-1.5">
                {g.replies.map((r) => (
                  <button
                    key={r.text}
                    type="button"
                    disabled={waiting}
                    onClick={() => void send(r.text)}
                    className={clsx(
                      "inline-flex max-w-full items-center gap-1.5 rounded-md border border-line bg-subtle px-2 py-1 text-left text-[12px] text-ink hover:border-line-strong hover:bg-surface disabled:opacity-50",
                      detectScript(r.text) !== "latin" && "indic py-0.5",
                    )}
                  >
                    <span className="truncate">{r.text}</span>
                    {r.tag && <span className="shrink-0 rounded bg-surface px-1 text-[10px] text-ink-3 ring-1 ring-line">{r.tag}</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
      {footer}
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

function Bubble({ m, tail, read, fresh }: { m: ChatMsg; tail: boolean; read: boolean; fresh: boolean }) {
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
    <div className={clsx("flex", mine ? "justify-end" : "justify-start", tail ? "mt-2" : "mt-0.5", fresh && "enter")}>
      <div
        className={clsx(
          "relative max-w-[82%] rounded-lg px-2.5 pt-1.5 pb-1.5 text-[14.5px] text-zinc-900 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)]",
          mine ? "bg-wa-out" : "bg-white",
          tail && (mine ? "rounded-tr-none" : "rounded-tl-none"),
        )}
      >
        {tail && <Tail side={mine ? "right" : "left"} className={mine ? "text-wa-out" : "text-white"} />}
        {m.author === "ops" && tail && <p className="mb-0.5 text-[12.5px] font-semibold text-wa-teal">Dellivery desk</p>}
        <span className={clsx("break-words whitespace-pre-wrap", indic && "indic")}>{mine ? m.text : <Linkify text={m.text} className="break-all text-wa-teal underline underline-offset-2" />}</span>
        <span className="float-right mt-1.5 ml-2 inline-flex translate-y-0.5 items-center gap-0.5 text-[10.5px] leading-none text-zinc-500">
          {formatClock(m.created_at)}
          {mine && <CheckCheck className={clsx("size-3.5", read ? "text-wa-tick" : "text-zinc-400")} aria-label={read ? "Read" : "Delivered"} />}
        </span>
      </div>
    </div>
  );
}
