import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import clsx from "clsx";
import { Activity, AlertOctagon, Repeat, ServerCog, ShieldCheck, Timer } from "lucide-react";
import { metrics } from "@/lib/ops/metrics";
import { listFilterValues } from "@/lib/ops/queries";
import { resolveRange } from "@/lib/ops/filters";
import { KNOWN_BRANDS } from "@/lib/brands/config";
import { LANGUAGE_NAMES, OUTCOME_LABELS, REASON_LABELS, formatDuration, formatInr, formatNumber, formatPct, label } from "@/lib/ops/format";
import type { Metrics } from "@/lib/ops/types";
import { Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { MetricCards, MetricCardsSkeleton } from "@/components/ops/MetricCards";
import { Funnel, Histogram, RescueBars, SplitBar } from "@/components/ops/Charts";
import { MetricsFilters } from "@/components/ops/MetricsFilters";
import { DbUnavailable } from "@/components/ops/DbUnavailable";

export const metadata: Metadata = { title: "Metrics" };

export default function MetricsPage({ searchParams }: PageProps<"/ops/metrics">) {
  return (
    <div className="mx-auto max-w-[1400px] space-y-5 px-4 py-6 lg:px-8">
      <Suspense fallback={<MetricsSkeleton />}>
        <MetricsLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function MetricsLoader({ searchParams }: { searchParams: PageProps<"/ops/metrics">["searchParams"] }) {
  const sp = await searchParams;
  await connection(); // the range is relative to now, so resolve it per request
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const r = resolveRange(one(sp.range));
  const brand = one(sp.brand);
  const sourceRaw = one(sp.source);
  const source = sourceRaw && ["live", "demo", "eval"].includes(sourceRaw) ? sourceRaw : undefined;
  let m: Metrics;
  let brands: string[];
  try {
    const [mm, values] = await Promise.all([metrics({ from: r.from, to: r.to, brand, source }), listFilterValues()]);
    m = mm;
    brands = [...new Set([...KNOWN_BRANDS, ...values.brands])].sort((a, b) => a.localeCompare(b));
  } catch (e) {
    return <DbUnavailable error={e} />;
  }
  const cpr = m.cost.costPerRescueInr;
  const over = cpr !== null && cpr > m.cost.thresholdInr;

  return (
    <>
      <PageHeader
        title="Pilot metrics"
        description="Rescued % = shipments with a re-attempt, address fix or prepaid switch ÷ contacted. Refreshes every 10 seconds."
        actions={<MetricsFilters range={r.range} brand={brand} source={source} brands={brands} />}
      />
      <MetricCards m={m} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Outcome funnel" description="From NDR to a rescued shipment" />
          <div className="p-4">
            <Funnel
              steps={[
                { label: "NDRs", value: m.ndrs },
                { label: "Contacted", value: m.contacted, hint: "agent sent ≥ 1 message" },
                { label: "Replied", value: m.replied },
                { label: "Resolved", value: m.resolved, hint: "structured outcome" },
                { label: "Rescued", value: m.rescued, hint: "re-attempt · address · prepaid" },
              ]}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Outcomes" description={`${formatNumber(m.conversations)} conversations`} />
          <div className="space-y-3 p-4">
            <SplitBar
              parts={m.outcomes.map((o) => ({
                label: label(OUTCOME_LABELS, o.outcome, "Open"),
                value: o.count,
                className: outcomeColor(o.outcome),
              }))}
            />
            <ul className="space-y-1.5 text-[13px]">
              {m.outcomes.map((o) => (
                <li key={o.outcome} className="flex items-center gap-2">
                  <span className={clsx("size-2 rounded-full", outcomeColor(o.outcome))} />
                  <span className="text-zinc-700">{o.outcome === "open" ? "Open / in progress" : label(OUTCOME_LABELS, o.outcome)}</span>
                  <span className="ml-auto tabular-nums text-zinc-900">{o.count}</span>
                  <span className="w-10 text-right text-xs tabular-nums text-zinc-400">{formatPct(m.conversations ? o.count / m.conversations : null, 0)}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Rescued % by reason" />
          <div className="p-4">
            <RescueBars rows={m.byReason} labelFor={(k) => label(REASON_LABELS, k)} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Rescued % by language" />
          <div className="p-4">
            <RescueBars rows={m.byLanguage} labelFor={(k) => LANGUAGE_NAMES[k] ?? k} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Rescued % by brand" />
          <div className="p-4">
            <RescueBars rows={m.byBrand} labelFor={(k) => k} />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Time to resolve"
            description={`Median ${formatDuration(m.medianResolveSec)} · p90 ${formatDuration(m.p90ResolveSec)} · first reply ${formatDuration(m.medianFirstReplySec)}`}
            action={<Timer className="size-4 text-zinc-400" />}
          />
          <div className="p-4">
            <Histogram buckets={m.resolveBuckets} highlightUpTo={4} />
          </div>
        </Card>

        <Card>
          <CardHeader title="Cost per rescued shipment" description="LLM tokens + messaging, against finance's line" />
          <div className="space-y-4 p-4">
            <div className="flex items-end justify-between">
              <div>
                <p className={clsx("text-3xl font-semibold tabular-nums tracking-tight", cpr === null ? "text-zinc-400" : over ? "text-rose-600" : "text-emerald-600")}>{formatInr(cpr)}</p>
                <p className="mt-0.5 text-xs text-zinc-500">per rescued shipment · {formatNumber(m.rescued)} rescued</p>
              </div>
              <span
                className={clsx(
                  "rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset",
                  cpr === null ? "bg-zinc-50 text-zinc-500 ring-zinc-200" : over ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200",
                )}
              >
                {cpr === null ? "No rescues yet" : over ? `▲ Over ₹${m.cost.thresholdInr}` : `✓ Under ₹${m.cost.thresholdInr}`}
              </span>
            </div>
            <ThresholdGauge value={cpr} threshold={m.cost.thresholdInr} />
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              <Mini label="LLM spend" value={formatInr(m.cost.llmCostInr, 3)} />
              <Mini label="LLM calls" value={formatNumber(m.cost.llmCalls)} />
              <Mini label="Tokens in / out" value={`${formatNumber(m.cost.inputTokens)} / ${formatNumber(m.cost.outputTokens)}`} />
              <Mini label="Outbound messages" value={`${formatNumber(m.cost.outboundMessages)} × ${formatInr(m.cost.messageCostInr, 2)}`} />
              <Mini label="Messaging spend" value={formatInr(m.cost.messagingCostInr)} />
              <Mini label="Total spend" value={formatInr(m.cost.totalCostInr)} />
            </dl>
          </div>
        </Card>

        <Card>
          <CardHeader title="TMS write-back health" description="Idempotent writes, retries and verification" action={<ServerCog className="size-4 text-zinc-400" />} />
          <div className="space-y-4 p-4">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-[13px]">
                <span className="text-zinc-700">Writes</span>
                <span className="tabular-nums text-zinc-900">{formatNumber(m.tms.writes.total)}</span>
              </div>
              <SplitBar
                parts={[
                  { label: "Succeeded", value: m.tms.writes.succeeded, className: "bg-emerald-500" },
                  { label: "Pending", value: m.tms.writes.pending, className: "bg-sky-400" },
                  { label: "Unknown", value: m.tms.writes.unknown, className: "bg-amber-400" },
                  { label: "Failed", value: m.tms.writes.failed, className: "bg-rose-500" },
                ]}
              />
              <p className="mt-1.5 text-xs text-zinc-500">
                {m.tms.writes.succeeded} succeeded · {m.tms.writes.pending} pending · {m.tms.writes.unknown} unknown · {m.tms.writes.failed} failed
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-2">
              <HealthTile icon={Activity} label="TMS calls" value={m.tms.calls} sub={`${m.tms.callsOk} OK · ${formatNumber(m.tms.totalAttempts)} write attempts`} />
              <HealthTile icon={Repeat} label="Retries" value={m.tms.retries} sub="backoff with jitter" tone={m.tms.retries ? "amber" : undefined} />
              <HealthTile icon={AlertOctagon} label="429 rate limited" value={m.tms.calls429} sub="Retry-After honoured" tone={m.tms.calls429 ? "amber" : undefined} />
              <HealthTile icon={AlertOctagon} label="5xx errors" value={m.tms.calls5xx} sub={`${m.tms.callsNetwork} timeouts / no response`} tone={m.tms.calls5xx ? "rose" : undefined} />
              <HealthTile icon={ShieldCheck} label="Verified by read" value={m.tms.verifiedByRead} sub="ambiguous writes checked" tone="emerald" />
              <HealthTile icon={ShieldCheck} label="Duplicates prevented" value={m.tms.duplicatesPrevented} sub="idempotent replays + ledger" tone="emerald" />
            </dl>
            {m.tms.byAction.length > 0 && (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left text-[11px] text-zinc-400">
                    <th className="font-medium">Action</th>
                    <th className="text-right font-medium">OK</th>
                    <th className="text-right font-medium">Failed</th>
                    <th className="text-right font-medium">Other</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {m.tms.byAction.map((a) => (
                    <tr key={a.action} className="border-t border-zinc-100">
                      <td className="py-1 capitalize text-zinc-700">{a.action.replace(/_/g, " ")}</td>
                      <td className="py-1 text-right text-emerald-700">{a.succeeded}</td>
                      <td className="py-1 text-right text-rose-700">{a.failed}</td>
                      <td className="py-1 text-right text-zinc-500">{a.other}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
      <p className="text-xs text-zinc-400">
        Generated {new Date(m.generatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST · range {m.range.from ? "since " + new Date(m.range.from).toLocaleDateString("en-IN") : "all time"}
      </p>
    </>
  );
}

function outcomeColor(o: string) {
  if (o === "reattempt") return "bg-emerald-600";
  if (o === "address_update") return "bg-emerald-400";
  if (o === "prepaid") return "bg-teal-300";
  if (o === "rto") return "bg-rose-500";
  if (o === "opt_out") return "bg-rose-300";
  if (o === "open") return "bg-zinc-200";
  return "bg-zinc-400";
}

function Mini({ label: l, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-zinc-50 px-2.5 py-2">
      <dt className="text-[11px] text-zinc-500">{l}</dt>
      <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">{value}</dd>
    </div>
  );
}

function HealthTile({ icon: Icon, label: l, value, sub, tone }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number; sub: string; tone?: "amber" | "rose" | "emerald" }) {
  return (
    <div className="rounded-lg border border-zinc-100 bg-zinc-50/60 px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[11px] text-zinc-500">
        <Icon className={clsx("size-3", tone === "amber" ? "text-amber-500" : tone === "rose" ? "text-rose-500" : tone === "emerald" ? "text-emerald-500" : "text-zinc-400")} />
        {l}
      </dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-zinc-900">{formatNumber(value)}</dd>
      <p className="truncate text-[10px] text-zinc-400">{sub}</p>
    </div>
  );
}

/** A track from ₹0 to 2× the threshold, with the ₹10 line marked and the current value as a dot. */
function ThresholdGauge({ value, threshold }: { value: number | null; threshold: number }) {
  const max = Math.max(threshold * 2, (value ?? 0) * 1.1);
  const pos = value === null ? null : Math.min(value / max, 1) * 100;
  const line = (threshold / max) * 100;
  return (
    <div className="pt-4">
      <div className="relative h-2 rounded-full bg-gradient-to-r from-emerald-100 via-emerald-50 to-rose-100">
        <div className="absolute -top-4 -translate-x-1/2 text-[10px] font-medium text-zinc-500" style={{ left: `${line}%` }}>
          ₹{threshold}
        </div>
        <div className="absolute -top-1 h-4 w-px bg-zinc-500" style={{ left: `${line}%` }} />
        {pos !== null && (
          <div
            className={clsx("absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white", value! > threshold ? "bg-rose-500" : "bg-emerald-500")}
            style={{ left: `${pos}%` }}
            title={formatInr(value)}
          />
        )}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-zinc-400">
        <span>₹0</span>
        <span>{formatInr(max, 0)}</span>
      </div>
    </div>
  );
}

function MetricsSkeleton() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-7 w-48" />
      <MetricCardsSkeleton />
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
    </div>
  );
}
