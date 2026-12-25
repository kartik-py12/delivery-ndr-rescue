// The daily ₹ budget for console-triggered eval/sim runs, against a real Postgres (skipped when it
// isn't running): reserve before a run, settle after, refuse once the day's cap is used.
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "@/lib/db/migrate";
import { setPoolForTests } from "@/lib/db";
import { DEFAULT_OPS_DAILY_INR, istDay, openOpsBudget, opsDailyBudgetInr, pgBudgetStore, RUN_ALLOWANCE_INR, settleOpsBudget } from "@/lib/eval/ops-budget";

const URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
const DAY = "2031-01-15"; // far from any real day, so tests never meet live rows
let pool: Pool | null = null;

beforeAll(async () => {
  const p = new Pool({ connectionString: URL, max: 4, connectionTimeoutMillis: 2000 });
  try {
    await p.query("SELECT 1");
    await migrate(p);
    pool = p;
    setPoolForTests(p);
  } catch (e) {
    console.warn(`[ops-budget] skipping: Postgres at ${URL} unreachable (${(e as Error).message})`);
    await p.end().catch(() => {});
  }
});

afterAll(async () => {
  if (pool) {
    await pool.query("DELETE FROM eval_ops_spend WHERE day >= '2031-01-01'");
    setPoolForTests(null);
    await pool.end();
  }
});

beforeEach(async () => {
  if (pool) await pool.query("DELETE FROM eval_ops_spend WHERE day >= '2031-01-01'");
});

describe("budget settings", () => {
  it("EVAL_OPS_DAILY_INR, default 40; junk falls back to the default; 0 switches console runs off", () => {
    expect(DEFAULT_OPS_DAILY_INR).toBe(40);
    expect(opsDailyBudgetInr({})).toBe(40);
    expect(opsDailyBudgetInr({ EVAL_OPS_DAILY_INR: "12.5" })).toBe(12.5);
    expect(opsDailyBudgetInr({ EVAL_OPS_DAILY_INR: "abc" })).toBe(40);
    expect(opsDailyBudgetInr({ EVAL_OPS_DAILY_INR: "-3" })).toBe(40);
    expect(opsDailyBudgetInr({ EVAL_OPS_DAILY_INR: "0" })).toBe(0);
  });
  it("the day is the IST calendar day", () => {
    expect(istDay(new Date("2026-12-25T18:29:00.000Z"))).toBe("2026-12-25"); // 23:59 IST
    expect(istDay(new Date("2026-12-25T18:31:00.000Z"))).toBe("2026-12-26"); // 00:01 IST
  });
});

describe("pgBudgetStore", () => {
  it("reserves a run's share, settles the real cost and refunds the rest", async ({ skip }) => {
    if (!pool) skip();
    const store = pgBudgetStore();
    const r = await openOpsBudget(store, { day: DAY, cap: 40 });
    expect(r).toMatchObject({ ok: true, budget: { day: DAY, cap: 40, allowanceInr: RUN_ALLOWANCE_INR, spentBefore: 0 } });
    if (!r.ok) throw new Error("unreachable");
    const after = await settleOpsBudget(store, r.budget, 1.2345);
    expect(after).toEqual({ day: DAY, cap_inr: 40, spent_inr: 1.2345, remaining_inr: 38.7655 });
    const row = (await pool!.query("SELECT spent_inr::float AS s, reserved_inr::float AS r, runs FROM eval_ops_spend WHERE day = $1", [DAY])).rows[0];
    expect(row).toEqual({ s: 1.2345, r: 0, runs: 1 });
  });

  it("the last share is what is left; once the cap is used, runs are refused with a clear error", async ({ skip }) => {
    if (!pool) skip();
    const store = pgBudgetStore();
    await pool!.query("INSERT INTO eval_ops_spend(day, spent_inr) VALUES ($1, 38)", [DAY]);
    const r = await openOpsBudget(store, { day: DAY, cap: 40 });
    expect(r.ok && r.budget.allowanceInr).toBe(2);
    if (!r.ok) throw new Error("unreachable");
    // While that run holds its share, nothing is left for another.
    const blocked = await openOpsBudget(store, { day: DAY, cap: 40 });
    expect(blocked).toMatchObject({ ok: false, status: 429, body: { error: "daily_budget_spent", cap_inr: 40 } });
    await settleOpsBudget(store, r.budget, 2.4); // a run may overshoot its share a little (in-flight conversations)
    const after = await openOpsBudget(store, { day: DAY, cap: 40 });
    expect(after.ok).toBe(false);
    if (after.ok) throw new Error("unreachable");
    expect(after.body.spent_inr).toBeCloseTo(40.4);
    expect(String(after.body.message)).toMatch(/₹40.*spent.*midnight IST/);
  });

  it("two runs at once never reserve more than the cap together", async ({ skip }) => {
    if (!pool) skip();
    const store = pgBudgetStore();
    const rs = await Promise.all(Array.from({ length: 6 }, () => openOpsBudget(store, { day: DAY, cap: 12 })));
    const granted = rs.filter((r) => r.ok).reduce((s, r) => s + (r.ok ? r.budget.allowanceInr : 0), 0);
    expect(granted).toBeLessThanOrEqual(12);
    expect(rs.filter((r) => !r.ok).length).toBeGreaterThan(0);
  });

  it("a cap of 0 refuses every console run", async ({ skip }) => {
    if (!pool) skip();
    expect((await openOpsBudget(pgBudgetStore(), { day: DAY, cap: 0 })).ok).toBe(false);
  });
});
