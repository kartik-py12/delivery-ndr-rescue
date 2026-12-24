import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth";
import { listBrandConfigs } from "@/lib/ops/brands";
import { LANGS } from "@/lib/ops/rules";
import { LOCKED_TEMPLATES, previewSamples, templateCatalog } from "@/lib/ops/templates-catalog";
import { RulesEditor } from "@/components/rules/RulesEditor";
import { DbUnavailable } from "@/components/ops/DbUnavailable";
import { PageHeader, Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Brand rules" };

export default function RulesPage({ searchParams }: PageProps<"/ops/rules">) {
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 lg:px-6">
      <PageHeader
        title="Brand rules"
        description="Each brand's profile for the agent: tone, the fixes it may offer, languages, timing, escalation and message wording. Brands can tighten these rules; the locked guardrails apply to every brand."
      />
      <Suspense fallback={<RulesSkeleton />}>
        <RulesLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function RulesLoader({ searchParams }: { searchParams: PageProps<"/ops/rules">["searchParams"] }) {
  const [sp, me] = await Promise.all([searchParams, requireUser()]);
  await connection();
  let brands;
  try {
    brands = await listBrandConfigs();
  } catch (e) {
    return <DbUnavailable error={e} />;
  }
  const want = typeof sp.brand === "string" ? sp.brand : undefined;
  const initialBrand = brands.find((b) => b.brand === want)?.brand ?? brands[0]?.brand ?? "";
  // Sample values with a stand-in brand; the editor swaps in the live display name and contact.
  const samples = Object.fromEntries(LANGS.map((l) => [l, previewSamples(l, { displayName: "{brand}", opsContact: "{ops}" })]));
  return <RulesEditor brands={brands} initialBrand={initialBrand} catalog={templateCatalog()} lockedTemplates={LOCKED_TEMPLATES} samples={samples} me={me} />;
}

function RulesSkeleton() {
  return (
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_300px]" aria-busy="true" aria-label="Loading brand rules">
      <Skeleton className="h-[420px]" />
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
      <Skeleton className="h-[360px]" />
    </div>
  );
}
