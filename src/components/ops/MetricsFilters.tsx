"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { RANGE_OPTIONS } from "@/lib/ops/filters";
import { Segmented } from "@/components/ui/primitives";

const select = "h-8 rounded-md border border-line bg-surface px-2.5 text-[13px] text-ink-2 outline-none focus:border-accent";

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

  return (
    <div className={clsx("flex flex-wrap items-center gap-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
      <Segmented label="Time range" value={range} onChange={(v) => go({ range: v })} options={RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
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
