import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Clock, IndianRupee, LifeBuoy, MessagesSquare } from "lucide-react";
import { formatDuration, formatInr, formatNumber, formatPct } from "@/lib/ops/format";
import type { Metrics } from "@/lib/ops/types";

interface CardProps {
  label: string;
  value: string;
  sub?: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "default" | "emerald" | "amber" | "rose";
}

function StatCard({ label, value, sub, icon: Icon, tone = "default" }: CardProps) {
  return (
    <div
      className={clsx(
        "relative overflow-hidden rounded-xl border bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
        tone === "amber" ? "border-amber-200" : tone === "rose" ? "border-rose-200" : "border-zinc-200",
      )}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-zinc-500">{label}</p>
        <Icon
          className={clsx(
            "size-4",
            tone === "emerald" ? "text-emerald-500" : tone === "amber" ? "text-amber-500" : tone === "rose" ? "text-rose-500" : "text-zinc-400",
          )}
        />
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-zinc-900">{value}</p>
      {sub && <div className="mt-1 truncate text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

export function MetricCards({ m }: { m: Metrics }) {
  const cpr = m.cost.costPerRescueInr;
  const overBudget = cpr !== null && cpr > m.cost.thresholdInr;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Contacted" value={formatNumber(m.contacted)} sub={`${formatNumber(m.replied)} replied · ${formatNumber(m.ndrs)} NDRs`} icon={MessagesSquare} />
      <StatCard label="Resolved" value={formatNumber(m.resolved)} sub={`${formatPct(m.contacted ? m.resolved / m.contacted : null, 0)} of contacted`} icon={CheckCircle2} />
      <StatCard
        label="Rescued"
        value={formatPct(m.rescuedPct)}
        sub={`${formatNumber(m.rescued)} rescued · ${formatNumber(m.rtoConfirmed)} RTO`}
        icon={LifeBuoy}
        tone="emerald"
      />
      <StatCard label="Median time to resolve" value={formatDuration(m.medianResolveSec)} sub={`p90 ${formatDuration(m.p90ResolveSec)} · target < 2h`} icon={Clock} />
      <StatCard
        label="₹ cost per rescue"
        value={formatInr(cpr)}
        sub={
          <span className={clsx("font-medium", cpr === null ? "text-zinc-500" : overBudget ? "text-rose-600" : "text-emerald-600")}>
            {cpr === null ? "no rescues yet" : overBudget ? `above ₹${m.cost.thresholdInr} line` : `under ₹${m.cost.thresholdInr} line`}
          </span>
        }
        icon={IndianRupee}
        tone={overBudget ? "rose" : "default"}
      />
      <StatCard
        label="Needs a human"
        value={formatNumber(m.needsHuman)}
        sub={`${formatNumber(m.handoffs)} hand-offs · ${formatNumber(m.optOuts)} opt-outs`}
        icon={AlertTriangle}
        tone={m.needsHuman > 0 ? "amber" : "default"}
      />
    </div>
  );
}

export function MetricCardsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-[106px] animate-pulse rounded-xl border border-zinc-200 bg-white" />
      ))}
    </div>
  );
}
