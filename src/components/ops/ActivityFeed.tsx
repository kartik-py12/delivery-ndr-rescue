"use client";

// The live activity rail: the latest notable event across every shipment. Polls with ?after=<id>
// so each tick only carries what's new; new lines slide in, nothing else moves.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Activity } from "lucide-react";
import { activityLine, activitySubject } from "@/lib/ops/activity";
import { formatClock } from "@/lib/ops/format";
import type { ActivityItem } from "@/lib/ops/types";
import { Dot } from "@/components/ui/primitives";

const KEEP = 40;

export function ActivityFeed({ initial, className }: { initial: ActivityItem[]; className?: string }) {
  const [items, setItems] = useState(initial);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const lastId = useRef(initial[0]?.id ?? 0);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/ops/activity?after=${lastId.current}&limit=30`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { items: ActivityItem[] };
        if (stopped || !data.items.length) return;
        lastId.current = Math.max(lastId.current, ...data.items.map((i) => i.id));
        setFresh(new Set(data.items.map((i) => i.id)));
        setItems((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          return [...data.items.filter((i) => !seen.has(i.id)), ...prev].slice(0, KEEP);
        });
      } catch {
        /* the next tick retries */
      }
    };
    const t = setInterval(tick, 4000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);

  const lines = items.map((it) => ({ it, line: activityLine(it) })).filter((x) => x.line);

  return (
    <section aria-label="Live activity" className={clsx("flex min-h-0 flex-col rounded-lg border border-line bg-surface", className)}>
      <header className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold">
          <Activity className="size-3.5 text-ink-3" aria-hidden /> Live activity
        </h2>
        <span className="text-[11px] text-ink-3">all shipments · IST</span>
      </header>
      {lines.length === 0 ? (
        <p className="px-4 py-10 text-center text-[13px] text-ink-3">Nothing yet. Events appear here as the agent works.</p>
      ) : (
        <ol className="scrollbar-thin min-h-0 flex-1 divide-y divide-line overflow-y-auto" aria-live="polite" aria-relevant="additions">
          {lines.map(({ it, line }) => (
            <li key={it.id} className={clsx(fresh.has(it.id) && "enter")}>
              {it.conversationId ? (
                <Link href={`/ops/c/${it.conversationId}`} className="flex gap-2.5 px-3.5 py-2 hover:bg-subtle focus-visible:bg-subtle">
                  <Row it={it} text={line!.text} tone={line!.tone} />
                </Link>
              ) : (
                <div className="flex gap-2.5 px-3.5 py-2">
                  <Row it={it} text={line!.text} tone={line!.tone} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Row({ it, text, tone }: { it: ActivityItem; text: string; tone: Parameters<typeof Dot>[0]["tone"] }) {
  return (
    <>
      <Dot tone={tone} className="mt-[7px]" />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline justify-between gap-2 text-[12px]">
          <span className="truncate font-medium text-ink">
            <span className="num font-mono">{activitySubject(it)}</span>
            <span className="font-normal text-ink-3"> · {it.customerFirstName}</span>
          </span>
          <time className="num shrink-0 font-mono text-[10.5px] text-ink-3" dateTime={it.createdAt}>
            {formatClock(it.createdAt, true)}
          </time>
        </p>
        <p className="mt-0.5 text-[12px] leading-snug text-ink-2">{text}</p>
      </div>
    </>
  );
}
