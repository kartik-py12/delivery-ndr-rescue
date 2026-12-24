import { Suspense } from "react";
import type { Metadata } from "next";
import { getSession } from "@/lib/auth";
import { parseQueueFilters } from "@/lib/ops/filters";
import { listConversations, listFilterValues } from "@/lib/ops/queries";
import { metrics } from "@/lib/ops/metrics";
import { KNOWN_BRANDS } from "@/lib/brands/config";
import { QueueView } from "@/components/ops/QueueView";
import { MetricCardsSkeleton } from "@/components/ops/MetricCards";
import { Skeleton } from "@/components/ui/primitives";
import { DbUnavailable } from "@/components/ops/DbUnavailable";

export const metadata: Metadata = { title: "Queue" };

export default function QueuePage({ searchParams }: PageProps<"/ops">) {
  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8">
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
    ]);
  } catch (e) {
    return <DbUnavailable error={e} />;
  }
  const [page, m, values] = data;
  const brands = [...new Set([...KNOWN_BRANDS, ...values.brands])].sort((a, b) => a.localeCompare(b));
  return <QueueView initial={page} initialMetrics={m} initialFilters={filters} brands={brands} />;
}

function QueueSkeleton() {
  return (
    <div className="space-y-5">
      <div>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-2 h-4 w-96 max-w-full" />
      </div>
      <MetricCardsSkeleton />
      <div className="rounded-xl border border-zinc-200 bg-white p-4">
        <Skeleton className="h-8 w-full" />
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="mt-3 h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
