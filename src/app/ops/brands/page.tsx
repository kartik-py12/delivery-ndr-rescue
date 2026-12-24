import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { listBrandConfigs } from "@/lib/ops/brands";
import { BrandEditor } from "@/components/ops/BrandEditor";
import { DbUnavailable } from "@/components/ops/DbUnavailable";
import { PageHeader, Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Brands" };

export default function BrandsPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 lg:px-8">
      <PageHeader
        title="Brand settings"
        description="Per-brand tone, the fixes the agent may offer, languages and reminder timing. The agent never offers refunds, discounts or free delivery for any brand."
      />
      <Suspense fallback={<div className="space-y-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>}>
        <BrandList />
      </Suspense>
    </div>
  );
}

async function BrandList() {
  await connection();
  let brands;
  try {
    brands = await listBrandConfigs();
  } catch (e) {
    return <DbUnavailable error={e} />;
  }
  return (
    <div className="space-y-3">
      {brands.map((b) => (
        <BrandEditor key={b.brand} cfg={b} />
      ))}
    </div>
  );
}
