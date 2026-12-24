"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowLeft, Bot, Eye, EyeOff, Hand, Headset, Lock, SendHorizontal, Undo2 } from "lucide-react";
import { findForbiddenPromises } from "@/lib/agent/guard";
import { LANGUAGE_NAMES, REASON_LABELS, STATUS_LABELS, displayName, label, statusTone } from "@/lib/ops/format";
import type { ConversationDetail } from "@/lib/ops/types";
import { Button, Kbd, LangBadge, Pill } from "@/components/ui/primitives";
import { InsightPanel, type InsightTab } from "./InsightPanel";
import { LiveIndicator } from "./LiveIndicator";
import { Transcript, type PendingMessage } from "./Transcript";
import { useHotkeys } from "./useHotkeys";
import { usePoll } from "./usePoll";

type MobilePanel = "chat" | InsightTab;

export function ConversationView({ initial, me }: { initial: ConversationDetail; me: string }) {
  const router = useRouter();
  const id = initial.conversation.id;
  const poll = usePoll<ConversationDetail>(`/api/ops/conversations/${encodeURIComponent(id)}`, 2000, initial);
  const d = poll.data;
  const c = d.conversation;
  const [panel, setPanel] = useState<MobilePanel>("chat");
  const [tab, setTab] = useState<InsightTab>("details");
  const [reasoning, setReasoning] = useState(true);
  const [busy, setBusy] = useState<"takeover" | "release" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const name = d.shipment?.customerFirstName ?? "Customer";
  const mine = c.takeoverBy === me;
  const other = c.takeoverBy && !mine ? c.takeoverBy : null;
  const optedOut = c.status === "opted_out";

  async function call(path: "takeover" | "release" | "messages", kind: "takeover" | "release" | "send", body?: unknown) {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(`/api/ops/conversations/${encodeURIComponent(id)}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { message?: string }).message ?? `Request failed (${res.status})`);
      poll.setData(json as ConversationDetail);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      void poll.refresh();
      return false;
    } finally {
      setBusy(null);
    }
  }

  const takeOver = () => !c.takeoverBy && !optedOut && !busy && void call("takeover", "takeover");
  const handBack = () => mine && !busy && void call("release", "release");

  useHotkeys({
    t: () => takeOver(),
    h: () => handBack(),
    r: () => setReasoning((v) => !v),
    Escape: () => router.push("/ops"),
  });

  async function send(text: string) {
    const key = `p${Date.now()}`;
    setPending((p) => [...p, { key, text }]);
    const ok = await call("messages", "send", { text });
    setPending((p) => p.filter((x) => x.key !== key));
    return ok;
  }

  return (
    <div className="flex h-[calc(100dvh-3rem)] flex-col lg:h-dvh">
      {/* Header */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2.5 lg:px-5">
        <Link href="/ops" className="rounded-md p-1.5 text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Back to the queue" title="Back to the queue (Esc)">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold">{name}</h1>
            <LangBadge lang={c.language} />
            <Pill tone={statusTone(c.status)} dot>
              {label(STATUS_LABELS, c.status)}
            </Pill>
            {c.takeoverBy && (
              <Pill tone="warn">
                <Headset className="size-3" aria-hidden /> {mine ? "You're handling this" : `${displayName(c.takeoverBy)} is handling this`}
              </Pill>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-ink-3">
            <span className="num font-mono">{c.awb}</span> · {c.brand} · {label(REASON_LABELS, c.reason)} · {LANGUAGE_NAMES[c.language ?? ""] ?? "language pending"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LiveIndicator state={poll.state} updatedAt={poll.updatedAt} className="hidden sm:inline-flex" />
          <Button variant="ghost" size="sm" onClick={() => setReasoning((v) => !v)} aria-pressed={reasoning} title="Show or hide AI reasoning (R)">
            {reasoning ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
            <span className="hidden sm:inline">{reasoning ? "Hide reasoning" : "Show reasoning"}</span>
          </Button>
          {!c.takeoverBy ? (
            <Button variant="warn" size="sm" onClick={takeOver} disabled={busy !== null || optedOut} title="Take over (T)">
              <Hand className="size-3.5" aria-hidden /> {busy === "takeover" ? "Taking over…" : "Take over"} <Kbd className="ml-0.5 border-black/20 bg-white/50 text-[#1d1300] shadow-none">T</Kbd>
            </Button>
          ) : mine ? (
            <Button variant="secondary" size="sm" onClick={handBack} disabled={busy !== null} title="Hand back to the bot (H)">
              <Undo2 className="size-3.5" aria-hidden /> {busy === "release" ? "Handing back…" : "Hand back"} <Kbd className="ml-0.5">H</Kbd>
            </Button>
          ) : null}
        </div>
      </header>

      {/* Phone / tablet panel switcher */}
      <div className="flex border-b border-line bg-surface px-2 xl:hidden" role="tablist" aria-label="Conversation panels">
        {(
          [
            ["chat", "Chat"],
            ["details", "Shipment"],
            ["timeline", "Timeline"],
            ["replay", "Replay"],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={panel === v}
            onClick={() => {
              setPanel(v);
              if (v !== "chat") setTab(v);
            }}
            className={clsx("-mb-px h-9 flex-1 border-b-2 text-[13px] font-medium", panel === v ? "border-ink text-ink" : "border-transparent text-ink-3")}
          >
            {l}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        <section className={clsx("min-h-0 min-w-0 flex-1 flex-col bg-canvas xl:flex", panel === "chat" ? "flex" : "hidden")} aria-label="Chat">
          {c.takeoverBy && (
            <div className={clsx("flex items-center gap-2 border-b px-4 py-2 text-[12.5px]", "border-warn-line bg-warn-soft text-warn-text")} role="status">
              <Headset className="size-3.5 shrink-0" aria-hidden />
              <span>
                <strong className="font-semibold">Bot paused.</strong> {mine ? "You're handling this chat; the agent stays silent until you hand it back." : `${displayName(c.takeoverBy)} is handling this chat.`}
              </span>
            </div>
          )}
          <Transcript messages={d.messages} events={d.events} customerName={name} lang={c.language} pending={pending} showReasoning={reasoning} />
          {error && (
            <p role="alert" className="border-t border-bad-line bg-bad-soft px-4 py-2 text-[13px] text-bad-text">
              {error}
            </p>
          )}
          <Composer
            lang={c.language}
            customerName={name}
            me={me}
            state={optedOut ? "opted_out" : !c.takeoverBy ? "bot" : other ? "other" : "mine"}
            other={other}
            busy={busy}
            onTakeOver={takeOver}
            onSend={send}
          />
        </section>

        <aside
          className={clsx(
            "scrollbar-thin min-h-0 w-full shrink-0 overflow-y-auto border-line bg-surface xl:block xl:w-[420px] xl:border-l",
            panel === "chat" ? "hidden" : "block",
          )}
          aria-label="Shipment details, timeline and replay"
        >
          <InsightPanel
            d={d}
            tab={tab}
            onTab={(t) => {
              setTab(t);
              setPanel(t);
            }}
          />
        </aside>
      </div>
    </div>
  );
}

// Desk quick replies per chat language. Neutral "we" in Hindi, Hinglish and Tamil so nobody's
// gender is assumed; none of them promises anything.
const QUICK_REPLIES: Record<string, string[]> = {
  en: [
    "Hi {name}, this is {me} from the Dellivery desk. I'm looking into your delivery now.",
    "Which day and time would suit you for the next attempt?",
    "Thanks, noted. I'll confirm here as soon as it's updated in our system.",
    "Sorry for the trouble. Is there anything else about this delivery I can help with?",
  ],
  hinglish: [
    "Hi {name}, Dellivery desk se {me} yahan. Hum aapki delivery check kar rahe hain.",
    "Agli delivery ke liye kaunsa din aur time theek rahega?",
    "Shukriya, note kar liya. System mein update hote hi yahin confirm karenge.",
    "Pareshani ke liye maafi. Is delivery mein aur kuch madad chahiye?",
  ],
  hi: [
    "नमस्ते {name} जी, Dellivery डेस्क से {me}। हम आपकी डिलीवरी देख रहे हैं।",
    "अगली डिलीवरी के लिए कौन-सा दिन और समय ठीक रहेगा?",
    "धन्यवाद, नोट कर लिया है। सिस्टम में अपडेट होते ही यहीं पुष्टि करेंगे।",
    "परेशानी के लिए खेद है। इस डिलीवरी के बारे में और कोई मदद चाहिए?",
  ],
  ta: [
    "வணக்கம் {name}, Dellivery டெஸ்கில் இருந்து {me}. உங்கள் டெலிவரியைப் பார்த்துக்கொண்டிருக்கிறோம்.",
    "அடுத்த டெலிவரிக்கு எந்த நாள், எந்த நேரம் வசதி?",
    "நன்றி, குறித்துக்கொண்டோம். அமைப்பில் புதுப்பித்தவுடன் இங்கே உறுதிசெய்வோம்.",
    "சிரமத்திற்கு வருந்துகிறோம். இந்த டெலிவரி பற்றி வேறு ஏதாவது உதவி வேண்டுமா?",
  ],
};

function Composer({
  lang,
  customerName,
  me,
  state,
  other,
  busy,
  onTakeOver,
  onSend,
}: {
  lang: string | null;
  customerName: string;
  me: string;
  state: "bot" | "mine" | "other" | "opted_out";
  other: string | null;
  busy: string | null;
  onTakeOver: () => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  // The desk is held to the same rule as the bot: no refunds, discounts or free delivery.
  const promises = text.trim() ? findForbiddenPromises(text) : [];

  async function submit() {
    const value = text.trim();
    if (!value || busy || promises.length) return;
    setText("");
    const ok = await onSend(value);
    if (!ok) setText(value); // keep the agent's words if the send failed
    area.current?.focus();
  }

  if (state !== "mine") {
    const copy = {
      bot: ["The agent is handling this chat", "Take over to pause the bot and reply as the Dellivery desk."],
      other: [`${displayName(other)} is handling this chat`, `The bot is paused. You can read along; only ${displayName(other)} can reply.`],
      opted_out: ["Customer opted out", "STOP is final: no more messages can be sent to this customer."],
    }[state];
    return (
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-surface px-4 py-3">
        <span className="flex size-8 items-center justify-center rounded-full bg-subtle text-ink-3" aria-hidden>
          {state === "bot" ? <Bot className="size-4" /> : <Lock className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{copy[0]}</p>
          <p className="text-xs text-ink-3">{copy[1]}</p>
        </div>
        {state === "bot" && (
          <Button variant="warn" onClick={onTakeOver} disabled={busy !== null}>
            <Hand className="size-4" aria-hidden /> {busy === "takeover" ? "Taking over…" : "Take over"}
          </Button>
        )}
      </div>
    );
  }

  const replies = QUICK_REPLIES[lang ?? "en"] ?? QUICK_REPLIES.en;
  return (
    <div className="border-t border-line bg-surface p-3">
      <div className="scrollbar-thin -mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {replies.map((q) => {
          const filled = q.replace("{name}", customerName).replace("{me}", displayName(me));
          return (
            <button
              key={q}
              type="button"
              onClick={() => {
                setText(filled);
                area.current?.focus();
              }}
              title={filled}
              className="max-w-[260px] shrink-0 truncate rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-2 hover:border-line-strong hover:bg-subtle"
            >
              {filled}
            </button>
          );
        })}
      </div>
      <div className={clsx("rounded-lg border bg-surface focus-within:ring-2", promises.length ? "border-bad-line focus-within:ring-bad/20" : "border-line-strong focus-within:border-accent focus-within:ring-accent/15")}>
        <label htmlFor="desk-reply" className="sr-only">
          Reply as the Dellivery desk
        </label>
        <textarea
          id="desk-reply"
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={2}
          maxLength={2000}
          placeholder={`Reply in ${LANGUAGE_NAMES[lang ?? "en"] ?? "English"} as the Dellivery desk…`}
          aria-describedby={promises.length ? "promise-warning" : undefined}
          className="block max-h-40 min-h-[52px] w-full resize-y rounded-t-lg bg-transparent px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-3"
        />
        <div className="flex items-center justify-between gap-2 border-t border-line px-2 py-1.5">
          <span className="text-[11px] text-ink-3">Enter to send · Shift+Enter for a new line</span>
          <Button variant="accent" size="sm" onClick={() => void submit()} disabled={!text.trim() || busy !== null || promises.length > 0}>
            Send <SendHorizontal className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
      {promises.length > 0 && (
        <p id="promise-warning" role="alert" className="mt-1.5 text-xs text-bad-text">
          “{promises[0]}” reads as a promise. The desk can't offer refunds, discounts, free delivery or cashback either; rephrase before sending.
        </p>
      )}
    </div>
  );
}
