// Plain HTML/CSS charts: one hue per chart, thin bars with rounded data ends, labels in text inks,
// a native title tooltip on every mark, and the exact numbers beside each bar (doubles as the table view).
import clsx from "clsx";
import { formatNumber, formatPct } from "@/lib/ops/format";
import type { Breakdown } from "@/lib/ops/types";

export function RescueBars({ rows, labelFor }: { rows: Breakdown[]; labelFor: (key: string) => string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-zinc-400">No data in this range.</p>;
  return (
    <table className="w-full text-[13px]">
      <thead className="sr-only">
        <tr>
          <th>Segment</th>
          <th>Rescued %</th>
          <th>Rescued / contacted</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const pct = r.rescuedPct ?? 0;
          return (
            <tr key={r.key} className="group" title={`${labelFor(r.key)}: ${formatPct(r.rescuedPct)} rescued (${r.rescued} of ${r.contacted} contacted; ${r.total} NDRs)`}>
              <td className="w-[34%] max-w-0 truncate py-1.5 pr-3 text-zinc-700">{labelFor(r.key)}</td>
              <td className="py-1.5">
                <div className="h-2 w-full rounded-full bg-zinc-100">
                  <div className="h-2 rounded-full bg-emerald-500 transition-all group-hover:bg-emerald-600" style={{ width: `${Math.max(pct * 100, pct > 0 ? 2 : 0)}%` }} />
                </div>
              </td>
              <td className="w-24 whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">
                <span className="font-medium text-zinc-900">{formatPct(r.rescuedPct, 0)}</span>
                <span className="ml-1.5 text-xs text-zinc-400">
                  {r.rescued}/{r.contacted}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Funnel({ steps }: { steps: { label: string; value: number; hint?: string }[] }) {
  const top = Math.max(steps[0]?.value ?? 0, 1);
  return (
    <ol className="space-y-2.5">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : null;
        return (
          <li key={s.label} title={`${s.label}: ${formatNumber(s.value)}${prev ? ` (${formatPct(prev ? s.value / prev : null, 0)} of previous step)` : ""}`}>
            <div className="mb-1 flex items-baseline justify-between text-[13px]">
              <span className="text-zinc-700">
                {s.label}
                {s.hint && <span className="ml-1.5 text-xs text-zinc-400">{s.hint}</span>}
              </span>
              <span className="tabular-nums">
                <span className="font-semibold text-zinc-900">{formatNumber(s.value)}</span>
                {prev !== null && <span className="ml-2 text-xs text-zinc-400">{formatPct(prev ? s.value / prev : null, 0)}</span>}
              </span>
            </div>
            <div className="h-6 w-full rounded-md bg-zinc-50">
              <div
                className={clsx("h-6 rounded-md", i === steps.length - 1 ? "bg-emerald-500" : "bg-emerald-200")}
                style={{ width: `${Math.max((s.value / top) * 100, s.value > 0 ? 1.5 : 0)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Histogram({ buckets, highlightUpTo }: { buckets: { label: string; count: number }[]; highlightUpTo?: number }) {
  const max = Math.max(...buckets.map((b) => b.count), 1);
  const total = buckets.reduce((a, b) => a + b.count, 0);
  return (
    <div>
      <div className="flex h-40 items-end gap-1.5">
        {buckets.map((b, i) => (
          <div key={b.label} className="group flex h-full flex-1 flex-col items-center justify-end" title={`${b.label}: ${b.count} conversation${b.count === 1 ? "" : "s"}`}>
            <span className="mb-1 text-[11px] tabular-nums text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100">{b.count}</span>
            <div
              className={clsx("w-full max-w-12 rounded-t", highlightUpTo !== undefined && i <= highlightUpTo ? "bg-emerald-500" : "bg-zinc-300", "group-hover:opacity-80")}
              style={{ height: `${(b.count / max) * 100}%`, minHeight: b.count ? 3 : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5 border-t border-zinc-200 pt-1.5">
        {buckets.map((b) => (
          <span key={b.label} className="flex-1 text-center text-[10px] text-zinc-500">
            {b.label}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-500">
        {total} resolved conversations{highlightUpTo !== undefined && " · green = within the 2-hour target"}
      </p>
    </div>
  );
}

export function SplitBar({ parts }: { parts: { label: string; value: number; className: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) return <div className="h-2.5 w-full rounded-full bg-zinc-100" />;
  return (
    <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full">
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value} (${formatPct(p.value / total, 0)})`} />
        ))}
    </div>
  );
}
