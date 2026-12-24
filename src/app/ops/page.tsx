import { Suspense } from "react";
import type { Metadata } from "next";
import { getSession } from "@/lib/auth";
import { parseQueueFilters } from "@/lib/ops/filters";
import { listConversations, listFilterValues, listRecentEvents } from "@/lib/ops/queries";
import { metrics } from "@/lib/ops/metrics";
import { KNOWN_BRANDS } from "@/lib/brands/config";
import { QueueView } from "@/components/ops/QueueView";
import { MetricStripSkeleton } from "@/components/ops/MetricStrip";
import { Skeleton } from "@/components/ui/primitives";
import { DbUnavailable } from "@/components/ops/DbUnavailable";

export const metadata: Metadata = { title: "Queue" };

export default function QueuePage({ searchParams }: PageProps<"/ops">) {
  return (
    <div className="mx-auto max-w-[1560px] px-4 py-5 lg:px-6">
      <Suspense fallback={<QueueSkeleton />}>
        <QueueLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function QueueLoader({ searchParams }: { searchParams: PageProps<"/ops">["searchParams"] }) {
  const [sp, session] = await Promise.all([searchParams, getSession()]);
  const filters = parseQueueFilters(sp);
  let data;
  try {
    data = await Promise.all([
      listConversations({ ...filters, cursor: undefined }, session?.user ?? null),
      metrics({ brand: filters.brand, source: filters.source }),
      listFilterValues(),
      listRecentEvents({ limit: 30 }),
    ]);
  } catch (e) {
    return <DbUnavailable error={e} />;
  }
  const [page, m, values, activity] = data;
  const brands = [...new Set([...KNOWN_BRANDS, ...values.brands])].sort((a, b) => a.localeCompare(b));
  return <QueueView initial={page} initialMetrics={m} initialFilters={filters} initialActivity={activity} brands={brands} />;
}

function QueueSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the queue">
      <div>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-2 h-4 w-96 max-w-full" />
      </div>
      <MetricStripSkeleton />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-lg border border-line bg-surface p-3">
          <Skeleton className="h-8 w-full" />
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="mt-3 h-10 w-full" />
          ))}
        </div>
        <Skeleton className="hidden h-[520px] xl:block" />
      </div>
    </div>
  );
}
