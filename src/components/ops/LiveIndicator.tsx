"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import type { PollState } from "./usePoll";

export function LiveIndicator({ state, updatedAt }: { state: PollState; updatedAt: number | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ago = updatedAt && now ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const offline = state === "offline";
  return (
    <span
      className={clsx(
        "inline-flex h-7 items-center gap-2 rounded-full px-2.5 text-xs font-medium ring-1 ring-inset",
        offline ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200",
      )}
      aria-live="polite"
    >
      <span className="relative flex size-2">
        <span className={clsx("live-dot absolute inline-flex size-full rounded-full", offline ? "bg-amber-500" : "bg-emerald-500")} />
      </span>
      {offline ? "Reconnecting…" : state === "syncing" ? "Syncing…" : ago === null || ago < 2 ? "Live" : `Live · ${ago}s ago`}
    </span>
  );
}
