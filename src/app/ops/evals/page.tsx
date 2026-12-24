import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import clsx from "clsx";
import { FlaskConical } from "lucide-react";
import { readEvalReport, type AccuracyRow } from "@/lib/ops/evals";
import { LANGUAGE_NAMES, OUTCOME_LABELS, formatDateTime, formatPct, label } from "@/lib/ops/format";
import { Card, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Evals" };

export default function EvalsPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 lg:px-8">
      <PageHeader title="Agent evals" description="Accuracy of the agent on the 300 labelled sample conversations (eval/report.json, written by npm run eval)." />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Report />
      </Suspense>
    </div>
  );
}

async function Report() {
  await connection();
  const r = await readEvalReport();
  if (!r) {
    return (
      <Card>
        <EmptyState icon={<FlaskConical className="size-5" />} title="No eval report yet">
          Run <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs">npm run eval</code> to score the agent; the report appears here.
        </EmptyState>
      </Card>
    );
  }
  const acc = r.overall?.accuracy ?? null;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-zinc-500">Overall accuracy</p>
          <p className={clsx("mt-2 text-3xl font-semibold tabular-nums", acc === null ? "text-zinc-400" : acc >= 0.9 ? "text-emerald-600" : acc >= 0.75 ? "text-amber-600" : "text-rose-600")}>
            {formatPct(acc)}
          </p>
          {r.overall?.total !== null && r.overall?.total !== undefined && (
            <p className="mt-1 text-xs text-zinc-500">
              {r.overall.correct ?? "?"} of {r.overall.total} conversations
            </p>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-zinc-500">Failures</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums text-zinc-900">{r.failures.length}</p>
          <p className="mt-1 text-xs text-zinc-500">listed below</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-zinc-500">Report</p>
          <p className="mt-2 truncate font-mono text-sm text-zinc-900">{r.path}</p>
          <p className="mt-1 text-xs text-zinc-500">{r.generatedAt ? `Generated ${formatDateTime(r.generatedAt)}` : `Updated ${formatDateTime(r.modifiedAt)}`} IST</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <AccuracyCard title="Accuracy by action" rows={r.byAction} labelFor={(k) => label(OUTCOME_LABELS, k)} />
        <AccuracyCard title="Accuracy by language" rows={r.byLanguage} labelFor={(k) => LANGUAGE_NAMES[k] ?? k} />
      </div>

      {r.extra.length > 0 && (
        <Card>
          <CardHeader title="Other figures" />
          <dl className="grid gap-3 p-4 sm:grid-cols-3">
            {r.extra.map((e) => (
              <div key={e.key} className="rounded-lg bg-zinc-50 px-3 py-2">
                <dt className="text-[11px] text-zinc-500">{e.key.replace(/_/g, " ")}</dt>
                <dd className="mt-0.5 font-mono text-sm text-zinc-900">{e.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      <Card>
        <CardHeader title="Failures" description="Where the agent's action or details differed from the gold label" />
        {r.failures.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-zinc-500">No failures. 🎉</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-zinc-50 text-[11px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Case</th>
                  <th className="px-4 py-2 font-medium">Lang</th>
                  <th className="px-4 py-2 font-medium">Expected</th>
                  <th className="px-4 py-2 font-medium">Got</th>
                  <th className="px-4 py-2 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {r.failures.map((f, i) => (
                  <tr key={`${f.id}-${i}`} className="align-top">
                    <td className="px-4 py-2 font-mono text-xs">{f.id}</td>
                    <td className="px-4 py-2 text-xs uppercase text-zinc-500">{f.language ?? "—"}</td>
                    <td className="max-w-[260px] break-words px-4 py-2 font-mono text-xs text-emerald-700">{f.expected}</td>
                    <td className="max-w-[260px] break-words px-4 py-2 font-mono text-xs text-rose-700">{f.got}</td>
                    <td className="indic px-4 py-2 text-xs text-zinc-600">{f.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function AccuracyCard({ title, rows, labelFor }: { title: string; rows: AccuracyRow[]; labelFor: (k: string) => string }) {
  return (
    <Card>
      <CardHeader title={title} />
      <div className="p-4">
        {rows.length === 0 ? (
          <p className="py-4 text-center text-sm text-zinc-400">Not in this report.</p>
        ) : (
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.key} title={`${labelFor(r.key)}: ${formatPct(r.accuracy)}`}>
                <div className="mb-1 flex items-baseline justify-between text-[13px]">
                  <span className="text-zinc-700">{labelFor(r.key)}</span>
                  <span className="tabular-nums">
                    <span className="font-medium text-zinc-900">{formatPct(r.accuracy)}</span>
                    {r.total !== null && (
                      <span className="ml-1.5 text-xs text-zinc-400">
                        {r.correct ?? "?"}/{r.total}
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-zinc-100">
                  <div
                    className={clsx("h-2 rounded-full", (r.accuracy ?? 0) >= 0.9 ? "bg-emerald-500" : (r.accuracy ?? 0) >= 0.75 ? "bg-amber-400" : "bg-rose-500")}
                    style={{ width: `${(r.accuracy ?? 0) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
