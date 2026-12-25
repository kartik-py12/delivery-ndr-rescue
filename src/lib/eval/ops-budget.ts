// Hard daily ₹ budget for eval and simulation runs started from the ops console.
//
// Why: /api/admin/eval and /api/admin/sim accept the ops session cookie on GET so the lead can run
// real-model measurements from a signed-in browser, with no secret in hand. A session is easy to get
// (the demo desk login is one click on a judge-facing deployment), so every such run spends from a
// per-day cap kept in Postgres (EVAL_OPS_DAILY_INR, default ₹40). Runs authenticated with the CRON
// secret are not counted (scripts/eval-remote.ts has its own budget).
//
// How: before a run starts it reserves a share (at most RUN_ALLOWANCE_INR, at most what is left) in
// one atomic statement, so parallel runs can't overshoot together. The run stops starting new
// conversations as it nears its share; when it ends it settles the real cost and the unused part of
// the share is released. A run that dies before settling leaves its share counted (fails safe).

import { sql as defaultSql, type Sql } from "@/lib/db";
import { dayInfo } from "@/lib/agent/time";

export const DEFAULT_OPS_DAILY_INR = 40;
/** The most one console run may reserve (a 25-conversation eval batch or a few persona runs cost well under this). */
export const RUN_ALLOWANCE_INR = 5;
/** A share smaller than this isn't worth starting a run for. */
export const MIN_RUN_INR = 0.25;
/** A run stops starting new conversations once it has spent this fraction of its share. */
export const STOP_AT_FRACTION = 0.75;

export function opsDailyBudgetInr(env: Record<string, string | undefined> = process.env): number {
  const raw = env.EVAL_OPS_DAILY_INR;
  if (raw === undefined || raw.trim() === "") return DEFAULT_OPS_DAILY_INR;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_OPS_DAILY_INR;
}

/** The IST calendar day (YYYY-MM-DD) the spend counts against. */
export function istDay(now: Date): string {
  return dayInfo(now, 0).iso;
}

export interface BudgetStore {
  /** Atomically reserve min(want, cap - spent - reserved) if that is at least `min`; null when refused. */
  reserve(day: string, want: number, cap: number, min: number): Promise<{ allowance: number; spentBefore: number } | null>;
  /** Release `reserved` and add `actual`; returns the day's spend after. */
  settle(day: string, reserved: number, actual: number): Promise<number>;
  spent(day: string): Promise<{ spent: number; reserved: number }>;
}

export function pgBudgetStore(q: Sql = defaultSql): BudgetStore {
  return {
    async reserve(day, want, cap, min) {
      await q("INSERT INTO eval_ops_spend(day) VALUES ($1) ON CONFLICT (day) DO NOTHING", [day]);
      const { rows } = await q<{ allowance: string; spent: string }>(
        `WITH cur AS (
           SELECT day, LEAST($2::numeric, $3::numeric - spent_inr - reserved_inr) AS allowance, spent_inr
           FROM eval_ops_spend WHERE day = $1 FOR UPDATE
         )
         UPDATE eval_ops_spend e
            SET reserved_inr = e.reserved_inr + cur.allowance, runs = e.runs + 1, updated_at = now()
           FROM cur
          WHERE e.day = cur.day AND cur.allowance >= $4::numeric
         RETURNING cur.allowance, cur.spent_inr AS spent`,
        [day, want, cap, min],
      );
      return rows[0] ? { allowance: Number(rows[0].allowance), spentBefore: Number(rows[0].spent) } : null;
    },
    async settle(day, reserved, actual) {
      const { rows } = await q<{ spent: string }>(
        `UPDATE eval_ops_spend
            SET reserved_inr = GREATEST(0, reserved_inr - $2::numeric), spent_inr = spent_inr + $3::numeric, updated_at = now()
          WHERE day = $1
         RETURNING spent_inr AS spent`,
        [day, reserved, Math.max(0, actual)],
      );
      return Number(rows[0]?.spent ?? actual);
    },
    async spent(day) {
      const { rows } = await q<{ spent: string; reserved: string }>("SELECT spent_inr AS spent, reserved_inr AS reserved FROM eval_ops_spend WHERE day = $1", [day]);
      return { spent: Number(rows[0]?.spent ?? 0), reserved: Number(rows[0]?.reserved ?? 0) };
    },
  };
}

export interface RunBudget {
  day: string;
  cap: number;
  /** What this run may spend; it stops starting conversations at STOP_AT_FRACTION of it. */
  allowanceInr: number;
  spentBefore: number;
}

export type OpenResult = { ok: true; budget: RunBudget } | { ok: false; status: number; body: Record<string, unknown> };

const inr = (n: number) => `₹${n.toFixed(2).replace(/\.00$/, "")}`;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Reserves this run's share of today's budget, or says clearly why not (JSON body for the response). */
export async function openOpsBudget(store: BudgetStore, opts: { day: string; cap: number }): Promise<OpenResult> {
  let got: Awaited<ReturnType<BudgetStore["reserve"]>>;
  try {
    got = opts.cap > 0 ? await store.reserve(opts.day, RUN_ALLOWANCE_INR, opts.cap, MIN_RUN_INR) : null;
  } catch {
    // Can't see the budget, so don't spend: fail closed.
    return { ok: false, status: 503, body: { error: "budget_unavailable", message: "The eval budget could not be read from the database, so the run did not start." } };
  }
  if (!got) {
    const s = await store.spent(opts.day).catch(() => ({ spent: NaN, reserved: 0 }));
    return {
      ok: false,
      status: 429,
      body: {
        error: "daily_budget_spent",
        message:
          opts.cap > 0
            ? `Today's ${inr(opts.cap)} budget for console-started eval/sim runs is spent (${inr(s.spent)} used${s.reserved > 0 ? `, ${inr(s.reserved)} held by runs in progress` : ""}). It resets at midnight IST. Runs with the CRON secret are not counted.`
            : "Console-started eval/sim runs are switched off (EVAL_OPS_DAILY_INR=0).",
        day: opts.day,
        cap_inr: opts.cap,
        spent_inr: round4(s.spent),
      },
    };
  }
  return { ok: true, budget: { day: opts.day, cap: opts.cap, allowanceInr: round4(got.allowance), spentBefore: round4(got.spentBefore) } };
}

/** Settles the run's real cost and returns the day's totals for the response. */
export async function settleOpsBudget(store: BudgetStore, b: RunBudget, actualInr: number): Promise<{ day: string; cap_inr: number; spent_inr: number; remaining_inr: number }> {
  const spent = await store.settle(b.day, b.allowanceInr, actualInr);
  return { day: b.day, cap_inr: b.cap, spent_inr: round4(spent), remaining_inr: round4(Math.max(0, b.cap - spent)) };
}
