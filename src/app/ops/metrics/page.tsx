import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { CircleAlert, CircleCheck, ShieldCheck } from "lucide-react";
import { metrics } from "@/lib/ops/metrics";
import { listFilterValues } from "@/lib/ops/queries";
import { resolveRange } from "@/lib/ops/filters";
import { KNOWN_BRANDS } from "@/lib/brands/config";
import { LANGUAGE_NAMES, OUTCOME_LABELS, REASON_LABELS, formatDuration, formatInr, formatNumber, formatPct, formatStamp, label } from "@/lib/ops/format";
import type { Breakdown, Metrics } from "@/lib/ops/types";
import { Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { MetricStrip, MetricStripSkeleton } from "@/components/ops/MetricStrip";
import { Funnel, Histogram, RateBars, SplitBar, ThresholdMeter, type Part } from "@/components/charts/Charts";
import { MetricsFilters } from "@/components/ops/MetricsFilters";
import { DbUnavailable } from "@/components/ops/DbUnavailable";

export const metadata: Metadata = { title: "Metrics" };

export default function MetricsPage({ searchParams }: PageProps<"/ops/metrics">) {
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 lg:px-6">
      <Suspense fallback={<MetricsSkeleton />}>
        <MetricsLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const rows = (b: Breakdown[], name: (k: string) => string) =>
  b.map((r) => ({ key: r.key, label: name(r.key), rate: r.rescuedPct, num: r.rescued, den: r.contacted, note: `${r.total} NDRs` }));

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
  const net = m.rtoAvoidedInr - m.cost.totalCostInr;
  const within2h = m.resolveBuckets.slice(0, 5).reduce((a, b) => a + b.count, 0);
  const resolvedTimed = m.resolveBuckets.reduce((a, b) => a + b.count, 0);

  return (
    <>
      <PageHeader
        title="Pilot metrics"
        description="Rescued % = re-attempt booked, address fixed or switched to prepaid, over customers contacted. Refreshes every 10 seconds."
        actions={<MetricsFilters range={r.range} brand={brand} source={source} brands={brands} />}
      />
      <MetricStrip m={m} />

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="From NDR to rescued shipment" description="Each step as a share of the step before it" />
          <div className="px-4 pt-1 pb-4">
            <Funnel
              steps={[
                { label: "NDRs", value: m.ndrs },
                { label: "Contacted", value: m.contacted, hint: "agent sent a message" },
                { label: "Replied", value: m.replied },
                { label: "Resolved", value: m.resolved, hint: "structured outcome" },
                { label: "Rescued", value: m.rescued, hint: "re-attempt · address · prepaid" },
              ]}
            />
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Outcomes" description={`${formatNumber(m.conversations)} conversations in range`} />
          <div className="space-y-4 px-4 pt-1 pb-4">
            <SplitBar parts={m.outcomes.map((o): Part => ({ label: o.outcome === "open" ? "Open" : label(OUTCOME_LABELS, o.outcome), value: o.count, fill: outcomeFill(o.outcome) }))} />
            <div>
              <h3 className="mb-1.5 text-[11.5px] font-medium text-ink-3">Channel</h3>
              <SplitBar
                tall={false}
                parts={[
                  { label: "Chat only", value: m.channels.chat, fill: "accent" },
                  { label: "Escalated to voice", value: m.channels.voice, fill: "warn" },
                ]}
              />
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Rescued % by reason" description="Over customers contacted" />
          <div className="px-4 pt-1 pb-4">
            <RateBars rows={rows(m.byReason, (k) => label(REASON_LABELS, k))} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Rescued % by language" description="Language the chat ended in" />
          <div className="px-4 pt-1 pb-4">
            <RateBars rows={rows(m.byLanguage, (k) => LANGUAGE_NAMES[k] ?? (k === "unknown" ? "Not detected" : k))} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Rescued % by brand" description="Brand rules can change what the agent offers" />
          <div className="px-4 pt-1 pb-4">
            <RateBars rows={rows(m.byBrand, (k) => k)} />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Time to resolve"
            description={`Median ${formatDuration(m.medianResolveSec)} · p90 ${formatDuration(m.p90ResolveSec)} · ${formatPct(resolvedTimed ? within2h / resolvedTimed : null, 0)} inside the 2-hour target`}
          />
          <div className="px-4 pb-4">
            <Histogram buckets={m.resolveBuckets} reference={{ afterIndex: 4, label: "2h target" }} caption={`${resolvedTimed} resolved conversations, by time from first message to outcome`} />
          </div>
        </Card>
        <Card>
          <CardHeader title="First response" description={`Median ${formatDuration(m.medianFirstResponseSec)} · p90 ${formatDuration(m.p90FirstResponseSec)} from the customer's first message to the next reply`} />
          <div className="px-4 pb-4">
            <Histogram buckets={m.firstResponseBuckets} fill="ok" caption="Conversations by how fast the agent or desk answered the customer's first message" />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Cost per rescued shipment" description="Model tokens plus messaging, against finance's ₹10 line" />
          <div className="space-y-4 px-4 pb-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className={`num text-[40px] leading-none font-semibold tracking-[-0.03em] ${cpr === null ? "text-ink-3" : over ? "text-bad-text" : "text-ink"}`}>{formatInr(cpr)}</p>
                <p className="mt-1.5 text-xs text-ink-3">per rescued shipment · {formatNumber(m.rescued)} rescued</p>
              </div>
              {cpr !== null && (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${over ? "bg-bad-soft text-bad-text" : "bg-ok-soft text-ok-text"}`}>
                  {over ? <CircleAlert className="size-3.5" aria-hidden /> : <CircleCheck className="size-3.5" aria-hidden />}
                  {over ? `Over the ₹${m.cost.thresholdInr} line` : `Under the ₹${m.cost.thresholdInr} line`}
                </span>
              )}
            </div>
            <ThresholdMeter value={cpr} threshold={m.cost.thresholdInr} />
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-[12.5px] sm:grid-cols-3">
              <Mini label="Model spend" value={formatInr(m.cost.llmCostInr, 3)} />
              <Mini label="Model calls" value={formatNumber(m.cost.llmCalls)} />
              <Mini label="Tokens in / out" value={`${formatNumber(m.cost.inputTokens)} / ${formatNumber(m.cost.outputTokens)}`} />
              <Mini label="Messages sent" value={`${formatNumber(m.cost.outboundMessages)} × ${formatInr(m.cost.messageCostInr)}`} />
              <Mini label="Total spend" value={formatInr(m.cost.totalCostInr)} />
              <Mini label="RTO ₹ avoided" value={formatInr(m.rtoAvoidedInr, 0)} />
            </dl>
            <p className="text-[11.5px] leading-relaxed text-ink-3">
              RTO ₹ avoided = {formatNumber(m.rescued)} rescued × ₹{m.rtoCostAssumptionInr}, an assumed cost per return (reverse freight and handling); replace it with Dellivery&apos;s real figure. Net of agent spend:{" "}
              <span className="num font-medium text-ink-2">{formatInr(net, 0)}</span>.
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader title="TMS reliability" description="Every call to the legacy TMS, and what idempotent write-back did about failures" />
          <div className="space-y-4 px-4 pb-4">
            <div>
              <div className="mb-2 flex items-baseline justify-between text-[12.5px]">
                <span className="text-ink-2">Writes</span>
                <span className="num font-medium text-ink">{formatNumber(m.tms.writes.total)}</span>
              </div>
              <SplitBar
                tall={false}
                parts={[
                  { label: "Succeeded", value: m.tms.writes.succeeded, fill: "ok" },
                  { label: "Pending", value: m.tms.writes.pending, fill: "accent" },
                  { label: "Unknown", value: m.tms.writes.unknown, fill: "warn" },
                  { label: "Failed", value: m.tms.writes.failed, fill: "bad" },
                ]}
              />
            </div>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-[12.5px] sm:grid-cols-3">
              <Mini label="TMS calls" value={formatNumber(m.tms.calls)} sub={`${formatNumber(m.tms.callsOk)} answered 2xx`} />
              <Mini label="5xx errors" value={formatNumber(m.tms.calls5xx)} sub="server errors absorbed" />
              <Mini label="429 rate limited" value={formatNumber(m.tms.calls429)} sub="Retry-After honoured" />
              <Mini label="Lost responses" value={formatNumber(m.tms.callsNetwork)} sub={`${formatNumber(m.tms.timeouts)} timeouts`} />
              <Mini label="Ambiguous writes" value={formatNumber(m.tms.ambiguousWrites)} sub="might have landed" />
              <Mini label="Verified by read" value={formatNumber(m.tms.verifiedByRead)} sub="checked before retrying" />
              <Mini label="Retries" value={formatNumber(m.tms.retries)} sub="same Idempotency-Key" />
              <Mini label="Duplicates prevented" value={formatNumber(m.tms.duplicatesPrevented)} sub="replays + ledger hits" />
              <Mini label="Double re-attempts" value={formatNumber(m.tms.doubleReattempts)} sub={m.tms.doubleReattempts === 0 ? "never double-booked" : "investigate now"} tone={m.tms.doubleReattempts === 0 ? "ok" : "bad"} />
            </dl>
            <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-3">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /> A 5xx or lost response may still have landed, so the agent reads the shipment back before retrying, and retries reuse the same key so the TMS applies each change at most once.
            </p>
          </div>
        </Card>
      </div>
      <p className="num text-[11px] text-ink-3">
        Generated {formatStamp(m.generatedAt)} IST · {m.range.from ? `since ${formatStamp(m.range.from)}` : "all time"}
      </p>
    </>
  );
}

function outcomeFill(o: string): Part["fill"] {
  if (["reattempt", "address_update", "prepaid"].includes(o)) return "ok";
  if (o === "rto") return "bad";
  if (o === "handed_off") return "warn";
  return "neutral";
}

function Mini({ label: l, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "ok" | "bad" }) {
  return (
    <div className="bg-surface px-3 py-2">
      <dt className="text-[11px] text-ink-3">{l}</dt>
      <dd className={`num mt-0.5 text-[15px] font-semibold ${tone === "ok" ? "text-ok-text" : tone === "bad" ? "text-bad-text" : "text-ink"}`}>{value}</dd>
      {sub && <p className="truncate text-[10.5px] text-ink-3">{sub}</p>}
    </div>
  );
}

function MetricsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading metrics">
      <Skeleton className="h-7 w-48" />
      <MetricStripSkeleton />
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
    </div>
  );
}
