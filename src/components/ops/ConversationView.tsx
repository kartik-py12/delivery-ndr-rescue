"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowLeft, Bot, Hand, Headset, Lock, SendHorizontal, Undo2 } from "lucide-react";
import { REASON_LABELS, STATUS_LABELS, displayName, label, statusTone } from "@/lib/ops/format";
import type { ConversationDetail } from "@/lib/ops/types";
import { Button, Card, CardHeader, LangBadge, Pill } from "@/components/ui/primitives";
import { LiveIndicator } from "./LiveIndicator";
import { OutcomeCard, ShipmentCard, TmsLedger } from "./ShipmentPanel";
import { Timeline } from "./Timeline";
import { Transcript, type PendingMessage } from "./Transcript";
import { usePoll } from "./usePoll";

type Panel = "chat" | "details" | "timeline";

export function ConversationView({ initial, me }: { initial: ConversationDetail; me: string }) {
  const id = initial.conversation.id;
  const poll = usePoll<ConversationDetail>(`/api/ops/conversations/${encodeURIComponent(id)}`, 3000, initial);
  const d = poll.data;
  const c = d.conversation;
  const [panel, setPanel] = useState<Panel>("chat");
  const name = d.shipment?.customerFirstName ?? "Customer";

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col lg:h-dvh">
      {/* Header */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-200 bg-white px-4 py-3 lg:px-6">
        <Link href="/ops" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" aria-label="Back to queue">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold">{name}</h1>
            <LangBadge lang={c.language} />
            <Pill tone={statusTone(c.status)} dot>
              {label(STATUS_LABELS, c.status)}
            </Pill>
            {c.takeoverBy && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-white">
                <Headset className="size-3" /> {c.takeoverBy === me ? "You're handling this" : `Taken over by ${displayName(c.takeoverBy)}`}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-zinc-500">
            <span className="font-mono">{c.awb}</span> · {c.brand} · {label(REASON_LABELS, c.reason)}
          </p>
        </div>
        <div className="ml-auto">
          <LiveIndicator state={poll.state} updatedAt={poll.updatedAt} />
        </div>
      </header>

      {/* Phone / tablet panel switcher */}
      <div className="flex border-b border-zinc-200 bg-white px-2 xl:hidden">
        {(
          [
            ["chat", "Chat"],
            ["details", "Shipment"],
            ["timeline", `Timeline · ${d.events.length}`],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            onClick={() => setPanel(v)}
            className={clsx(
              "-mb-px h-10 flex-1 border-b-2 text-[13px] font-medium lg:flex-none lg:px-4",
              panel === v ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-500",
              v === "chat" && "lg:hidden",
              // On tablets the chat is always visible, so the side panel defaults to the shipment.
              v === "details" && panel === "chat" && "lg:border-zinc-900 lg:text-zinc-900",
            )}
          >
            {l}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* (a) transcript + (b) composer */}
        <section className={clsx("min-h-0 min-w-0 flex-1 flex-col border-zinc-200 lg:flex lg:border-r", panel === "chat" ? "flex" : "hidden")}>
          <Transcript messages={d.messages} customerName={name} />
          <Composer detail={d} me={me} onUpdate={(next) => poll.setData(next)} refresh={poll.refresh} />
        </section>

        {/* (c) shipment + outcome */}
        <aside
          className={clsx(
            "scrollbar-thin min-h-0 w-full shrink-0 space-y-4 overflow-y-auto bg-zinc-50/60 p-4 lg:w-[360px] xl:block xl:w-[330px] xl:border-r xl:border-zinc-200",
            panel === "details" ? "block" : panel === "chat" ? "hidden lg:block" : "hidden",
          )}
        >
          <OutcomeCard d={d} />
          <ShipmentCard d={d} />
          <Card>
            <CardHeader title="TMS writes ledger" description="One row per Idempotency-Key; retries reuse the key." />
            <div className="px-4">
              <TmsLedger writes={d.tmsWrites} />
            </div>
          </Card>
        </aside>

        {/* Timeline */}
        <aside
          className={clsx(
            "scrollbar-thin min-h-0 w-full shrink-0 overflow-y-auto bg-white p-4 lg:w-[360px] xl:block xl:w-[400px]",
            panel === "timeline" ? "block" : "hidden",
          )}
        >
          <h2 className="text-[13px] font-semibold text-zinc-900">Shipment timeline</h2>
          <p className="mb-3 mt-0.5 text-xs text-zinc-500">NDR, messages, decisions, every TMS call and the write-back result.</p>
          <Timeline events={d.events} />
        </aside>
      </div>
    </div>
  );
}

const QUICK_REPLIES = [
  "Hi {name}, this is {me} from the Dellivery desk. I'm looking into your delivery now.",
  "Sorry for the trouble. Could you tell me a good time for the next delivery attempt?",
  "Thanks for your patience — I've updated this in our system.",
];

function Composer({ detail, me, onUpdate, refresh }: { detail: ConversationDetail; me: string; onUpdate: (d: ConversationDetail) => void; refresh: () => Promise<void> }) {
  const c = detail.conversation;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"takeover" | "release" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const area = useRef<HTMLTextAreaElement>(null);
  const mine = c.takeoverBy === me;
  const other = c.takeoverBy && !mine ? c.takeoverBy : null;
  const optedOut = c.status === "opted_out";

  async function call(path: string, kind: "takeover" | "release" | "send", body?: unknown) {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(`/api/ops/conversations/${encodeURIComponent(c.id)}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { message?: string }).message ?? `Request failed (${res.status})`);
      onUpdate(json as ConversationDetail);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      void refresh();
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || busy) return;
    const key = `p${Date.now()}`;
    setPending((p) => [...p, { key, text: value }]);
    setText("");
    const ok = await call("messages", "send", { text: value });
    if (ok) setPending((p) => p.filter((x) => x.key !== key));
    else {
      setPending((p) => p.filter((x) => x.key !== key));
      setText(value); // keep the agent's words so nothing is lost on a failed send
    }
    area.current?.focus();
  }

  return (
    <div className="border-t border-zinc-200 bg-white">
      {pending.length > 0 && (
        <div className="border-b border-zinc-100 px-4 py-2 text-xs text-zinc-500">Sending {pending.length} message{pending.length > 1 ? "s" : ""}…</div>
      )}
      {error && <p className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-[13px] text-rose-700">{error}</p>}

      {!c.takeoverBy ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="flex size-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Bot className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-zinc-900">{optedOut ? "Customer opted out" : "The agent is handling this chat"}</p>
            <p className="text-xs text-zinc-500">{optedOut ? "No more messages can be sent to this customer." : "Take over to pause the bot and reply as the Dellivery desk."}</p>
          </div>
          <Button variant="primary" onClick={() => call("takeover", "takeover")} disabled={busy !== null || optedOut}>
            <Hand className="size-4" /> {busy === "takeover" ? "Taking over…" : "Take over"}
          </Button>
        </div>
      ) : other ? (
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="flex size-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
            <Lock className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-zinc-900">{displayName(other)} is handling this chat</p>
            <p className="text-xs text-zinc-500">The bot is paused. You can read along; only {displayName(other)} can reply.</p>
          </div>
        </div>
      ) : (
        <div className="p-3">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {QUICK_REPLIES.map((q) => {
              const filled = q.replace("{name}", detail.shipment?.customerFirstName ?? "there").replace("{me}", displayName(me));
              return (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setText(filled);
                    area.current?.focus();
                  }}
                  className="max-w-[260px] truncate rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50"
                >
                  {filled}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl border border-zinc-300 bg-white focus-within:border-zinc-900 focus-within:ring-2 focus-within:ring-zinc-900/10">
            <textarea
              ref={area}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              maxLength={2000}
              placeholder={optedOut ? "Customer opted out" : "Reply as Dellivery desk…  (Enter to send, Shift+Enter for a new line)"}
              disabled={optedOut}
              className="block max-h-40 min-h-[52px] w-full resize-y rounded-t-xl bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-zinc-400"
            />
            <div className="flex items-center justify-between gap-2 border-t border-zinc-100 px-2 py-1.5">
              <Button variant="ghost" size="sm" onClick={() => call("release", "release")} disabled={busy !== null}>
                <Undo2 className="size-3.5" /> {busy === "release" ? "Handing back…" : "Hand back to bot"}
              </Button>
              <div className="flex items-center gap-2">
                <span className="hidden text-[11px] text-zinc-400 sm:inline">Sends as “Dellivery desk”</span>
                <Button variant="accent" size="sm" onClick={() => void send()} disabled={!text.trim() || busy !== null || optedOut}>
                  Send <SendHorizontal className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
