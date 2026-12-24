// The ops head's numbers in one dense strip: no cards, hairline dividers, the value is the loudest
// thing in each cell. Status (₹ line, people waiting) always comes with an icon and words.
import clsx from "clsx";
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { formatCompact, formatDuration, formatInr, formatNumber, formatPct } from "@/lib/ops/format";
import type { Metrics } from "@/lib/ops/types";

function Cell({ label, value, sub, tone, title }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "ok" | "warn" | "bad"; title?: string }) {
  return (
    <div className="min-w-0 px-3.5 py-3" title={title}>
      <p className="truncate text-[11.5px] text-ink-3">{label}</p>
      <p className={clsx("mt-1 truncate text-[20px] leading-none font-semibold tracking-[-0.02em]", tone === "ok" ? "text-ok-text" : tone === "bad" ? "text-bad-text" : "text-ink")}>{value}</p>
      {sub && <div className="mt-1.5 truncate text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

export function MetricStrip({ m }: { m: Metrics }) {
  const cpr = m.cost.costPerRescueInr;
  const over = cpr !== null && cpr > m.cost.thresholdInr;
  return (
    <section aria-label="Pilot metrics" className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3 xl:grid-cols-9 [&>*]:bg-surface [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1">
      <Cell label="Contacted" value={formatNumber(m.contacted)} sub={`${formatNumber(m.replied)} replied · ${formatNumber(m.ndrs)} NDRs`} />
      <Cell label="Auto-resolved" value={formatPct(m.autoResolvedPct, 0)} sub={`${formatNumber(m.autoResolved)} with no human`} title="Resolved without any desk message or takeover, over contacted" />
      <Cell label="Rescued" value={formatPct(m.rescuedPct, 1)} tone="ok" sub={`${formatNumber(m.rescued)} rescued · ${formatNumber(m.rtoConfirmed)} RTO`} title="Re-attempt, address fix or prepaid switch, over contacted" />
      <Cell label="Time to resolve" value={formatDuration(m.medianResolveSec)} sub={`median · p90 ${formatDuration(m.p90ResolveSec)} · target 2h`} />
      <Cell label="First response" value={formatDuration(m.medianFirstResponseSec)} sub="median, after first reply" />
      <Cell
        label="To a human"
        value={formatNumber(m.handedToHuman)}
        sub={
          m.needsHuman > 0 ? (
            <span className="inline-flex items-center gap-1 text-warn-text">
              <CircleAlert className="size-3" aria-hidden /> {m.needsHuman} waiting now
            </span>
          ) : (
            "nobody waiting"
          )
        }
      />
      <Cell label="To voice" value={formatNumber(m.escalatedVoice)} sub={`${formatPct(m.conversations ? m.escalatedVoice / m.conversations : null, 0)} of conversations`} />
      <Cell
        label="₹ per rescue"
        value={formatInr(cpr)}
        tone={cpr === null ? undefined : over ? "bad" : undefined}
        sub={
          cpr === null ? (
            "no rescues yet"
          ) : (
            <span className={clsx("inline-flex items-center gap-1", over ? "text-bad-text" : "text-ok-text")}>
              {over ? <CircleAlert className="size-3" aria-hidden /> : <CircleCheck className="size-3" aria-hidden />}
              {over ? "above" : "under"} ₹{m.cost.thresholdInr} line
            </span>
          )
        }
      />
      <Cell label="RTO ₹ avoided" value={`₹${formatCompact(Math.round(m.rtoAvoidedInr))}`} sub={`rescued × ₹${m.rtoCostAssumptionInr} (assumed)`} title={`Assumes each avoided return would have cost ₹${m.rtoCostAssumptionInr} in reverse freight and handling`} />
    </section>
  );
}

export function MetricStripSkeleton() {
  return <div className="skeleton h-[86px] rounded-lg" />;
}
