"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { RANGE_OPTIONS } from "@/lib/ops/filters";

export function MetricsFilters({ range, brand, source, brands }: { range: string; brand?: string; source?: string; brands: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (next: { range?: string; brand?: string; source?: string }) => {
    const p = new URLSearchParams();
    const merged = { range, brand, source, ...next };
    if (merged.range && merged.range !== "all") p.set("range", merged.range);
    if (merged.brand) p.set("brand", merged.brand);
    if (merged.source) p.set("source", merged.source);
    start(() => router.replace(`/ops/metrics${p.size ? `?${p}` : ""}`, { scroll: false }));
  };
  // The page is server-rendered; refresh it on a timer so the numbers stay live.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 10_000);
    return () => clearInterval(t);
  }, [router]);

  const select = "h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-700 outline-none focus:border-zinc-400";
  return (
    <div className={clsx("flex flex-wrap items-center gap-2 transition-opacity", pending && "opacity-60")}>
      <div className="inline-flex rounded-lg bg-zinc-100 p-0.5">
        {RANGE_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => go({ range: o.value })}
            className={clsx("rounded-md px-2.5 py-1 text-[13px] font-medium", range === o.value ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800")}
          >
            {o.label}
          </button>
        ))}
      </div>
      <select aria-label="Brand" value={brand ?? ""} onChange={(e) => go({ brand: e.target.value || undefined })} className={select}>
        <option value="">All brands</option>
        {brands.map((b) => (
          <option key={b}>{b}</option>
        ))}
      </select>
      <select aria-label="Source" value={source ?? ""} onChange={(e) => go({ source: e.target.value || undefined })} className={select}>
        <option value="">All sources</option>
        <option value="live">Live</option>
        <option value="demo">Demo</option>
        <option value="eval">Eval</option>
      </select>
    </div>
  );
}
