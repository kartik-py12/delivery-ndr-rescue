"use client";

// Judge mode's right half: the ops console's live view of the same conversation, read-only.
// Reasoning cards and the timeline update as the judge types on the left.
import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ExternalLink, Eye, EyeOff } from "lucide-react";
import { LANGUAGE_NAMES, REASON_LABELS, STATUS_LABELS, label, outcomeTone, statusTone, OUTCOME_LABELS } from "@/lib/ops/format";
import type { ConversationDetail } from "@/lib/ops/types";
import { Button, LangBadge, Pill } from "@/components/ui/primitives";
import { InsightPanel, type InsightTab } from "@/components/ops/InsightPanel";
import { LiveIndicator } from "@/components/ops/LiveIndicator";
import { Transcript } from "@/components/ops/Transcript";
import { usePoll } from "@/components/ops/usePoll";

export function DemoMirror({ token, initial }: { token: string; initial: ConversationDetail }) {
  const poll = usePoll<ConversationDetail>(`/api/demo/${encodeURIComponent(token)}`, 1500, initial);
  const d = poll.data;
  const c = d.conversation;
  const [tab, setTab] = useState<InsightTab>("timeline");
  const [reasoning, setReasoning] = useState(true);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold">Ops console · live view</h2>
            <LangBadge lang={c.language} />
            <Pill tone={statusTone(c.status)} dot>
              {label(STATUS_LABELS, c.status)}
            </Pill>
            {c.outcome && <Pill tone={outcomeTone(c.outcome)}>{label(OUTCOME_LABELS, c.outcome)}</Pill>}
          </div>
          <p className="mt-0.5 truncate text-xs text-ink-3">
            <span className="num font-mono">{c.awb}</span> · {c.brand} · {label(REASON_LABELS, c.reason)} · {LANGUAGE_NAMES[c.language ?? ""] ?? "language pending"}
          </p>
        </div>
        <LiveIndicator state={poll.state} updatedAt={poll.updatedAt} />
        <Button variant="ghost" size="sm" onClick={() => setReasoning((v) => !v)} aria-pressed={reasoning}>
          {reasoning ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
          {reasoning ? "Hide reasoning" : "Show reasoning"}
        </Button>
        <Link href={`/ops/c/${c.id}`} className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-accent-text hover:bg-accent-soft" title="Sign in as ritu / ritu-demo or fatima / fatima-demo">
          Take over in console <ExternalLink className="size-3" aria-hidden />
        </Link>
      </header>
      <div className="flex min-h-0 flex-1 flex-col 2xl:flex-row">
        <div className={clsx("flex min-h-[320px] min-w-0 flex-1 flex-col bg-canvas")}>
          <Transcript messages={d.messages} events={d.events} customerName={d.shipment?.customerFirstName ?? "Customer"} lang={c.language} showReasoning={reasoning} />
        </div>
        <div className="scrollbar-thin max-h-[48%] min-h-0 overflow-y-auto border-t border-line 2xl:max-h-none 2xl:w-[400px] 2xl:border-t-0 2xl:border-l">
          <InsightPanel d={d} tab={tab} onTab={setTab} />
        </div>
      </div>
    </div>
  );
}
