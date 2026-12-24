"use client";

import { useState, type ReactNode } from "react";
import clsx from "clsx";

/** Side by side on wide screens; a two-tab switch on phones so each half gets the full width. */
export function JudgeTabs({ customer, ops }: { customer: ReactNode; ops: ReactNode }) {
  const [tab, setTab] = useState<"customer" | "ops">("customer");
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex border-b border-line bg-surface px-2 lg:hidden" role="tablist" aria-label="Judge mode panels">
        {(
          [
            ["customer", "Customer chat"],
            ["ops", "Ops live view"],
          ] as const
        ).map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={clsx("-mb-px h-10 flex-1 border-b-2 text-[13px] font-medium", tab === v ? "border-ink text-ink" : "border-transparent text-ink-3")}>
            {l}
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 gap-4 p-3 lg:grid-cols-[400px_minmax(0,1fr)] lg:p-4">
        <div className={clsx("min-h-0", tab === "customer" ? "block" : "hidden lg:block")}>{customer}</div>
        <div className={clsx("min-h-0", tab === "ops" ? "block" : "hidden lg:block")}>{ops}</div>
      </div>
    </div>
  );
}
