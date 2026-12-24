"use client";

// Hand-built SVG/HTML charts for the metrics page. Rules (see the dataviz method): one axis,
// thin marks with rounded data ends, hairline recessive grid, labels in text inks (never the
// series colour), the exact number beside each mark, and a hover/focus tooltip on every mark.
// Colours come from the semantic tokens, so light and dark mode both resolve.
import { useId, useState, type ReactNode } from "react";
import clsx from "clsx";
import { formatInr, formatNumber, formatPct } from "@/lib/ops/format";

type Fill = "accent" | "ok" | "warn" | "bad" | "neutral";
const FILL: Record<Fill, string> = { accent: "var(--accent)", ok: "var(--ok)", warn: "var(--warn)", bad: "var(--bad)", neutral: "var(--ink-3)" };
const BG: Record<Fill, string> = { accent: "bg-accent", ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", neutral: "bg-ink-3" };

/** A floating tooltip anchored inside a relative container. */
function Tooltip({ x, y, children }: { x: number | string; y: number; children: ReactNode }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11.5px] whitespace-nowrap text-ink shadow-pop"
      style={{ left: x, top: y - 8 }}
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ horizontal bars (rates)

export interface RateRow {
  key: string;
  label: string;
  rate: number | null; // 0..1
  num: number;
  den: number;
  note?: string;
}

/** Rate per segment as horizontal bars on a shared 0–100% axis, value printed at the tip. */
export function RateBars({ rows, fill = "ok", unit = "rescued", empty = "No data in this range." }: { rows: RateRow[]; fill?: Fill; unit?: string; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  if (!rows.length) return <p className="py-8 text-center text-[13px] text-ink-3">{empty}</p>;
  return (
    <div>
      <div className="relative">
        {/* Gridlines at 0/25/50/75/100% behind the bars. */}
        <div className="pointer-events-none absolute inset-y-0 right-[64px] left-[34%]" aria-hidden>
          {[0, 25, 50, 75, 100].map((t) => (
            <span key={t} className={clsx("absolute inset-y-0 w-px", t === 0 ? "bg-line-strong" : "bg-line")} style={{ left: `${t}%` }} />
          ))}
        </div>
        <table className="relative w-full text-[12.5px]">
          <caption className="sr-only">{`${unit} rate by segment`}</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">Segment</th>
              <th scope="col">Rate</th>
              <th scope="col">Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pct = r.rate ?? 0;
              const on = hover === r.key;
              return (
                <tr
                  key={r.key}
                  tabIndex={0}
                  onMouseEnter={() => setHover(r.key)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(r.key)}
                  onBlur={() => setHover(null)}
                  className="outline-none focus-visible:bg-subtle"
                  aria-label={`${r.label}: ${formatPct(r.rate)} ${unit}, ${r.num} of ${r.den}`}
                >
                  <th scope="row" className="w-[34%] max-w-0 truncate py-[5px] pr-3 text-left font-normal text-ink-2">
                    {r.label}
                  </th>
                  <td className="relative py-[5px]">
                    <div className="h-3.5" />
                    <div
                      className={clsx("absolute top-1/2 left-0 h-3.5 -translate-y-1/2 rounded-r-[4px] transition-opacity", BG[fill], hover && !on && "opacity-45")}
                      style={{ width: `${Math.max(pct * 100, pct > 0 ? 1 : 0)}%` }}
                    />
                    {on && (
                      <div className="pointer-events-none absolute -top-1 left-0 z-10 -translate-y-full rounded-md border border-line bg-surface px-2 py-1 text-[11px] whitespace-nowrap shadow-pop" role="tooltip">
                        <span className="font-medium">{r.label}</span> · {formatPct(r.rate)} {unit} · {r.num} of {r.den}
                        {r.note ? ` · ${r.note}` : ""}
                      </div>
                    )}
                  </td>
                  <td className="num w-[64px] py-[5px] pl-2 text-right whitespace-nowrap">
                    <span className="font-medium text-ink">{formatPct(r.rate, 0)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="num relative mt-1 mr-[64px] ml-[34%] h-3 text-[10px] text-ink-3" aria-hidden>
          {[0, 50, 100].map((t) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: `${t}%` }}>
              {t}%
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ funnel

export function Funnel({ steps }: { steps: { label: string; value: number; hint?: string }[] }) {
  const top = Math.max(steps[0]?.value ?? 0, 1);
  const [hover, setHover] = useState<number | null>(null);
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : null;
        const last = i === steps.length - 1;
        const conv = prev ? s.value / prev : null;
        return (
          <li
            key={s.label}
            tabIndex={0}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            className="relative grid grid-cols-[110px_1fr_auto] items-center gap-3 outline-none focus-visible:bg-subtle sm:grid-cols-[132px_1fr_auto]"
            aria-label={`${s.label}: ${formatNumber(s.value)}${conv !== null ? `, ${formatPct(conv, 0)} of the previous step` : ""}`}
          >
            <span className="min-w-0 text-[12.5px] text-ink-2">
              <span className="block truncate">{s.label}</span>
              {s.hint && <span className="block truncate text-[10.5px] text-ink-3">{s.hint}</span>}
            </span>
            <span className="relative h-6">
              <span className="absolute inset-y-0 left-0 w-full rounded-[4px] bg-subtle" aria-hidden />
              <span
                className={clsx("absolute inset-y-0 left-0 rounded-[4px] transition-opacity", last ? "bg-ok" : "bg-accent")}
                // Ordinal steps of one hue: earlier stages lighter, the rescued step in green.
                style={{ width: `${Math.max((s.value / top) * 100, s.value > 0 ? 1 : 0)}%`, opacity: hover !== null && hover !== i ? 0.3 : last ? 1 : 0.4 + 0.6 * (i / Math.max(steps.length - 2, 1)) }}
              />
            </span>
            <span className="num w-[86px] text-right text-[12.5px]">
              <span className="font-semibold text-ink">{formatNumber(s.value)}</span>
              {conv !== null && <span className="ml-1.5 text-[11px] text-ink-3">{formatPct(conv, 0)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ------------------------------------------------------------------ column histogram

export function Histogram({
  buckets,
  fill = "accent",
  reference,
  caption,
}: {
  buckets: { label: string; count: number }[];
  fill?: Fill;
  /** Dashed reference line drawn after bucket `afterIndex`, e.g. the 2-hour target. */
  reference?: { afterIndex: number; label: string };
  caption: string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 520;
  const H = 180;
  const pad = { l: 32, r: 8, t: 14, b: 26 };
  const max = Math.max(...buckets.map((b) => b.count), 1);
  const step = niceStep(max);
  const yMax = Math.ceil(max / step) * step;
  const band = (W - pad.l - pad.r) / buckets.length;
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / yMax);
  const total = buckets.reduce((a, b) => a + b.count, 0);
  const ticks = Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step);

  return (
    <figure className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-labelledby={`${id}-cap`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--line-strong)" : "var(--line)"} strokeWidth={1} />
            <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize="10" fill="var(--ink-3)" className="num">
              {t}
            </text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const cx = pad.l + band * i + band / 2;
          const top = y(b.count);
          const h = y(0) - top;
          const r = Math.min(4, h);
          return (
            <g key={b.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {/* Hit target covers the whole band, not just the thin bar. */}
              <rect x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t - pad.b} fill="transparent" />
              {b.count > 0 && (
                <path
                  d={`M${cx - bw / 2},${y(0)} V${top + r} Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top} H${cx + bw / 2 - r} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r} V${y(0)} Z`}
                  fill={FILL[fill]}
                  opacity={hover !== null && hover !== i ? 0.45 : 1}
                />
              )}
              {b.count > 0 && (
                <text x={cx} y={top - 4} textAnchor="middle" fontSize="10" fill="var(--ink-2)" className="num">
                  {b.count}
                </text>
              )}
              <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--ink-3)">
                {b.label}
              </text>
            </g>
          );
        })}
        {reference && (
          <g aria-hidden>
            <line
              x1={pad.l + band * (reference.afterIndex + 1)}
              x2={pad.l + band * (reference.afterIndex + 1)}
              y1={pad.t - 6}
              y2={y(0)}
              stroke="var(--ink-2)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
            <text x={pad.l + band * (reference.afterIndex + 1) + 5} y={pad.t} fontSize="10" fill="var(--ink-2)">
              {reference.label}
            </text>
          </g>
        )}
      </svg>
      {hover !== null && (
        <Tooltip x={`${((pad.l + band * hover + band / 2) / W) * 100}%`} y={0}>
          <span className="font-medium">{buckets[hover].label}</span> · {buckets[hover].count} conversation{buckets[hover].count === 1 ? "" : "s"} ·{" "}
          {formatPct(total ? buckets[hover].count / total : null, 0)}
        </Tooltip>
      )}
      <figcaption id={`${id}-cap`} className="mt-1 text-[11.5px] text-ink-3">
        {caption}
      </figcaption>
      <table className="sr-only">
        <caption>{caption}</caption>
        <tbody>
          {buckets.map((b) => (
            <tr key={b.label}>
              <th scope="row">{b.label}</th>
              <td>{b.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function niceStep(max: number): number {
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// ------------------------------------------------------------------ split (one whole, in parts)

export interface Part {
  label: string;
  value: number;
  fill: Fill;
}

/** Tall segmented bar with shares printed inside blocks that fit, and a legend in block order. */
export function SplitBar({ parts, tall = true }: { parts: Part[]; tall?: boolean }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const [hover, setHover] = useState<string | null>(null);
  if (!total) return <div className={clsx("w-full rounded-[4px] bg-subtle", tall ? "h-7" : "h-2")} />;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div>
      <div className={clsx("relative flex w-full gap-[2px]", tall ? "h-7" : "h-2")} role="img" aria-label={shown.map((p) => `${p.label} ${p.value} (${formatPct(p.value / total, 0)})`).join(", ")}>
        {shown.map((p) => {
          const share = p.value / total;
          return (
            <div
              key={p.label}
              onMouseEnter={() => setHover(p.label)}
              onMouseLeave={() => setHover(null)}
              className={clsx("relative flex items-center overflow-visible px-1.5 first:rounded-l-[4px] last:rounded-r-[4px]", BG[p.fill], hover && hover !== p.label && "opacity-50")}
              style={{ width: `${share * 100}%` }}
            >
              {tall && share >= 0.12 && <span className={clsx("num text-[11px] font-semibold", p.fill === "warn" ? "text-[#1d1300]" : "text-white")}>{formatPct(share, 0)}</span>}
              {hover === p.label && (
                <span className="pointer-events-none absolute -top-1 left-1/2 z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-surface px-2 py-1 text-[11px] whitespace-nowrap text-ink shadow-pop" role="tooltip">
                  {p.label} · {formatNumber(p.value)} · {formatPct(share, 0)}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-2">
        {shown.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={clsx("size-2 rounded-[2px]", BG[p.fill])} aria-hidden />
            {p.label}
            <span className="num text-ink-3">{formatNumber(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ threshold meter

/** Value on a ₹0 → 2× threshold track with the finance line marked. */
export function ThresholdMeter({ value, threshold }: { value: number | null; threshold: number }) {
  const format = (v: number) => formatInr(v, 0);
  const max = Math.max(threshold * 2, (value ?? 0) * 1.15);
  const pos = value === null ? null : Math.min(value / max, 1) * 100;
  const line = (threshold / max) * 100;
  const over = value !== null && value > threshold;
  return (
    <div className="pt-5" role="img" aria-label={value === null ? "No rescues yet" : `${format(value)} against a ${format(threshold)} line: ${over ? "over" : "under"}`}>
      <div className="relative h-2 rounded-full bg-subtle">
        <div className="absolute inset-y-0 left-0 rounded-full bg-ok-soft" style={{ width: `${line}%` }} />
        <div className="absolute -top-5 -translate-x-1/2 text-[10px] font-medium text-ink-2" style={{ left: `${line}%` }}>
          {format(threshold)} line
        </div>
        <div className="absolute -top-1.5 h-5 w-[1.5px] bg-ink-2" style={{ left: `${line}%` }} />
        {pos !== null && <div className={clsx("absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface", over ? "bg-bad" : "bg-ok")} style={{ left: `${pos}%` }} />}
      </div>
      <div className="num mt-1.5 flex justify-between text-[10px] text-ink-3">
        <span>{format(0)}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}
