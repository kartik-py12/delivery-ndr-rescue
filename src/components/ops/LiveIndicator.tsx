"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import type { PollState } from "./usePoll";

/** "Live" with a pulse while polling succeeds; turns amber and says so when it can't reach the server. */
export function LiveIndicator({ state, updatedAt, className }: { state: PollState; updatedAt: number | null; className?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ago = updatedAt && now ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const offline = state === "offline";
  return (
    <span
      className={clsx("inline-flex h-6 items-center gap-2 rounded-full border px-2.5 text-[11px] font-medium", offline ? "border-warn-line bg-warn-soft text-warn-text" : "border-line bg-surface text-ink-2", className)}
      aria-live="polite"
    >
      <span className="relative flex size-2" aria-hidden>
        {!offline && <span className="live-ring absolute inline-flex size-full rounded-full bg-ok" />}
        <span className={clsx("relative inline-flex size-2 rounded-full", offline ? "bg-warn" : "bg-ok")} />
      </span>
      {offline ? "Reconnecting…" : state === "syncing" ? "Syncing…" : ago === null || ago < 3 ? "Live" : `Live · ${ago}s ago`}
    </span>
  );
}
