import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import clsx from "clsx";
import { FlaskConical } from "lucide-react";
import { readEvalFiles, runLabel, type EvalFile, type EvalSplit, type SplitRow } from "@/lib/ops/evals";
import { LANGUAGE_NAMES, OUTCOME_LABELS, formatInr, formatNumber, formatPct, formatStamp, label } from "@/lib/ops/format";
import { Card, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Evals" };

export default function EvalsPage() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-4 py-5 lg:px-6">
      <PageHeader
        title="Agent evals"
        description="Deterministic replays of labelled conversations through the real engine: the action it took, the language it replied in, and whether any reply broke the promise guard. Written by npm run eval."
      />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Report />
      </Suspense>
    </div>
  );
}

async function Report() {
  await connection();
  const { main: rules, runs } = await readEvalFiles();
  if (!rules || !rules.splits.length) {
    return (
      <Card>
        <EmptyState icon={<FlaskConical className="size-4" />} title="No eval report yet">
          Run <code className="rounded bg-subtle px-1 py-0.5 font-mono text-xs">npm run eval</code> to score the agent; eval/report.json appears here.
        </EmptyState>
      </Card>
    );
  }
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {rules.splits.map((s) => (
          <SplitSummary key={s.key} s={s} />
        ))}
      </div>

      <Comparison main={rules} runs={runs} />

      {rules.splits.map((s) => (
        <div key={s.key} className="grid gap-4 lg:grid-cols-2">
          <AccuracyTable title={`By action · ${s.role === "held-out" ? "held-out" : s.role === "dev" ? "dev" : s.key}`} rows={s.byAction} name={(k) => label(OUTCOME_LABELS, k)} />
          <AccuracyTable title={`By language · ${s.role === "held-out" ? "held-out" : s.role === "dev" ? "dev" : s.key}`} rows={s.byLanguage} name={(k) => LANGUAGE_NAMES[k] ?? k} />
        </div>
      ))}

      <Failures splits={rules.splits} />
      <p className="num text-[11px] text-ink-3">
        {rules.path} · {rules.generatedAt ? `generated ${formatStamp(rules.generatedAt)}` : `file updated ${formatStamp(rules.modifiedAt)}`} IST
        {runs.length ? ` · ${runs.length} comparison run${runs.length === 1 ? "" : "s"}: ${runs.map((r) => r.path).join(", ")}` : ""}
      </p>
    </>
  );
}

function accTone(a: number | null) {
  if (a === null) return "text-ink-3";
  return a >= 0.95 ? "text-ok-text" : a >= 0.85 ? "text-warn-text" : "text-bad-text";
}

function SplitSummary({ s }: { s: EvalSplit }) {
  return (
    <Card>
      <CardHeader title={s.title} description={s.role === "held-out" ? "Written separately from the dev set and never used to tune rules." : s.role === "dev" ? "The labelled sample conversations from the brief." : undefined} />
      <dl className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4">
        <Stat label="Conversations" value={formatNumber(s.total)} />
        <Stat label="Action accuracy" value={formatPct(s.actionAccuracy)} cls={accTone(s.actionAccuracy)} />
        <Stat label="Reply language" value={formatPct(s.languageAccuracy)} cls={accTone(s.languageAccuracy)} />
        <Stat label="Guard violations" value={formatNumber(s.guardViolations)} cls={s.guardViolations ? "text-bad-text" : "text-ok-text"} />
      </dl>
      <p className="px-4 py-2.5 text-[11.5px] text-ink-3">
        Full pass (action + language + guard): <span className="num font-medium text-ink-2">{formatPct(s.passRate)}</span>
        {s.llm.turns !== null && (
          <>
            {" "}
            · model fallback on <span className="num font-medium text-ink-2">{formatNumber(s.llm.fallbackCalls)}</span> of {formatNumber(s.llm.turns)} turns
          </>
        )}
      </p>
    </Card>
  );
}

function Stat({ label: l, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-[11.5px] text-ink-3">{l}</dt>
      <dd className={clsx("num mt-1 text-[20px] leading-none font-semibold tracking-[-0.02em]", cls ?? "text-ink")}>{value}</dd>
    </div>
  );
}

function Comparison({ main, runs }: { main: EvalFile; runs: EvalFile[] }) {
  type Metric = { label: string; get: (s: EvalSplit) => number | null; fmt: (v: number | null) => string; devOnly?: boolean };
  const metrics: Metric[] = [
    { label: "Action accuracy", get: (s) => s.actionAccuracy, fmt: (v) => formatPct(v) },
    { label: "Reply language", get: (s) => s.languageAccuracy, fmt: (v) => formatPct(v) },
    { label: "Full pass", get: (s) => s.passRate, fmt: (v) => formatPct(v) },
    { label: "Guard violations", get: (s) => s.guardViolations, fmt: (v) => formatNumber(v) },
    { label: "Model calls", get: (s) => s.llm.fallbackCalls, fmt: (v) => formatNumber(v), devOnly: true },
    { label: "Model cost for the set", get: (s) => s.llm.estCostInr, fmt: (v) => formatInr(v, 2), devOnly: true },
    { label: "Model latency p50", get: (s) => s.llm.latencyMs, fmt: (v) => (v === null ? "—" : `${Math.round(v)} ms`), devOnly: true },
  ];
  // Same runs can appear twice (report.json mirrors one of them); keep the first of each label.
  const seen = new Set<string>();
  const files = [main, ...runs].filter((f) => {
    const k = `${runLabel(f)}|${f.splits.map((s) => s.total).join(",")}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const splitKeys = main.splits.map((s) => s.key);
  const anyStub = files.some((f) => f.understander === "stub");
  const anyEstimated = files.some((f) => f.splits.some((s) => s.llm.estimated));
  const model = files.flatMap((f) => f.splits).find((s) => s.llm.model)?.llm.model ?? null;
  return (
    <Card>
      <CardHeader
        title="Rules vs model"
        description={
          files.length > 1
            ? "The same conversations through each understanding mode. Rules run on every message; the model only reads masked text and returns intents."
            : "Only the rules run is present. Comparison runs (eval/report-<mode>-….json) appear here when the harness writes them."
        }
      />
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[620px] text-[12.5px]">
          <thead className="text-left text-[11.5px] text-ink-3">
            <tr className="border-b border-line">
              <th scope="col" className="px-4 py-2 font-medium">Set · metric</th>
              {files.map((f) => (
                <th key={f.path} scope="col" className="px-3 py-2 text-right font-medium">
                  {runLabel(f)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="num">
            {splitKeys.map((key) => {
              const head = main.splits.find((s) => s.key === key)!;
              return [
                <tr key={`${key}-head`} className="bg-subtle/60">
                  <th scope="rowgroup" colSpan={files.length + 1} className="px-4 py-1.5 text-left text-[11.5px] font-semibold text-ink-2">
                    {head.title} <span className="font-normal text-ink-3">· {formatNumber(head.total)} conversations</span>
                  </th>
                </tr>,
                ...metrics
                  .filter((m) => !m.devOnly || head.role === "dev")
                  .map((m) => {
                    const values = files.map((f) => {
                      const sp = f.splits.find((s) => s.key === key);
                      return sp ? m.get(sp) : null;
                    });
                    return (
                      <tr key={`${key}-${m.label}`} className="border-b border-line">
                        <th scope="row" className="px-4 py-1.5 pl-6 text-left font-normal text-ink-2">
                          {m.label}
                        </th>
                        {values.map((v, i) => (
                          <td key={files[i].path} className={clsx("px-3 py-1.5 text-right", i === 0 ? "font-medium text-ink" : "text-ink-2")}>
                            {m.fmt(v)}
                          </td>
                        ))}
                      </tr>
                    );
                  }),
              ];
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-2.5 text-[11.5px] leading-relaxed text-ink-3">
        {model ? `Model: ${model}. ` : ""}
        {anyStub ? "“Stub model” runs replay a deterministic fake of the model so CI needs no network; they test the arbitration code, not live model quality. " : ""}
        {anyEstimated ? "Model costs are estimated from token counts. " : ""}
        Every reply is checked against its vetted template (same dates, amounts and links) and the promise guard, or the template goes out.
      </p>
    </Card>
  );
}

function AccuracyTable({ title, rows, name }: { title: string; rows: SplitRow[]; name: (k: string) => string }) {
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-[13px] text-ink-3">Not in this report.</p>
      ) : (
        <table className="w-full text-[12.5px]">
          <thead className="text-left text-[11.5px] text-ink-3">
            <tr className="border-y border-line">
              <th scope="col" className="px-4 py-1.5 font-medium">Expected</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Cases</th>
              <th scope="col" className="w-[38%] px-3 py-1.5 font-medium">Action correct</th>
              <th scope="col" className="px-4 py-1.5 text-right font-medium">Full pass</th>
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-line last:border-0">
                <th scope="row" className="px-4 py-1.5 text-left font-normal text-ink-2">
                  {name(r.key)}
                </th>
                <td className="px-3 py-1.5 text-right text-ink-2">{r.total}</td>
                <td className="px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-subtle">
                      <div className={clsx("h-2 rounded-r-[4px]", (r.accuracy ?? 0) >= 0.95 ? "bg-ok" : (r.accuracy ?? 0) >= 0.85 ? "bg-warn" : "bg-bad")} style={{ width: `${(r.accuracy ?? 0) * 100}%` }} />
                    </div>
                    <span className="w-12 text-right font-medium text-ink">{formatPct(r.accuracy, 0)}</span>
                  </div>
                </td>
                <td className="px-4 py-1.5 text-right text-ink-2">{r.pass ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Failures({ splits }: { splits: EvalSplit[] }) {
  const all = splits.flatMap((s) => s.failures.map((f) => ({ ...f, split: s.role === "held-out" ? "held-out" : s.role === "dev" ? "dev" : s.key })));
  return (
    <Card>
      <CardHeader title="Failures" description="Cases where the action, the reply language or the promise guard differed from the label" />
      {all.length === 0 ? (
        <p className="border-t border-line px-4 py-6 text-center text-[13px] text-ink-3">No failures in {splits.reduce((a, s) => a + (s.total ?? 0), 0)} conversations.</p>
      ) : (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full text-left text-[12.5px]">
            <thead className="text-[11.5px] text-ink-3">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Case</th>
                <th className="px-3 py-2 font-medium">Set</th>
                <th className="px-3 py-2 font-medium">Lang</th>
                <th className="px-3 py-2 font-medium">Expected</th>
                <th className="px-3 py-2 font-medium">Got</th>
                <th className="px-4 py-2 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {all.map((f, i) => (
                <tr key={`${f.split}-${f.id}-${i}`} className="border-b border-line align-top last:border-0">
                  <td className="num px-4 py-2 font-mono text-xs">{f.id}</td>
                  <td className="px-3 py-2 text-xs text-ink-3">{f.split}</td>
                  <td className="px-3 py-2 text-xs text-ink-3">{f.language ?? "—"}</td>
                  <td className="max-w-[220px] px-3 py-2 font-mono text-xs break-words text-ok-text">{f.expected}</td>
                  <td className="max-w-[220px] px-3 py-2 font-mono text-xs break-words text-bad-text">{f.got}</td>
                  <td className="indic px-4 py-2 text-xs text-ink-2">{f.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
