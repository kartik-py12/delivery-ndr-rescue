// /api/admin/eval from a signed-in browser: the ops session as auth on GET, engine=conductor, and the
// hard daily ₹ budget for session-triggered runs (Postgres; the budget tests skip when it isn't
// running). The model is replaced by fakes that report a cost and never answer: no network.
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as null | { user: string; exp: number },
  converserOpts: [] as { apiKey: string }[],
  costPerCall: 0.01,
}));
vi.mock("@/lib/auth", () => ({ getSession: async () => h.session }));
vi.mock("@/lib/agent/conductor/converse", () => ({
  CONDUCTOR_MODELS: ["deepseekv4.1-flash-1214", "glm5.3"],
  conductorModel: (m?: string | null) => m ?? "deepseekv4.1-flash-1214",
  createSarvamConverser: (opts: { apiKey: string; model?: string; onUsage?: (u: unknown) => void; onAttempt?: (a: unknown) => void }) => {
    h.converserOpts.push(opts);
    return async () => {
      opts.onUsage?.({ model: "m", inputTokens: 1500, outputTokens: 120, costInr: h.costPerCall, latencyMs: 5 });
      opts.onAttempt?.({ ok: false, attempt: 1, latencyMs: 5, error: "bad_json" });
      return null; // the turn falls back to the rules engine
    };
  },
}));
vi.mock("@/lib/agent/llm", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/llm")>()),
  createSarvamUnderstander: (opts: { onUsage?: (u: unknown) => void }) => async () => {
    opts.onUsage?.({ model: "m", inputTokens: 300, outputTokens: 80, costInr: h.costPerCall, latencyMs: 5 });
    return null;
  },
}));
// The conductor as specified: ask the model, and on null fall back to the rules engine for the turn.
vi.mock("@/lib/agent/conductor/conductor", async () => {
  const { handleCustomerMessage } = await import("@/lib/agent/engine");
  return {
    conductorTurn: async (ctx: import("@/lib/agent/types").AgentContext, state: import("@/lib/agent/types").AgentState, text: string, ports: import("@/lib/agent/types").AgentPorts) => {
      await ports.converse?.({ channel: ctx.channel ?? "chat", system: "s", messages: [{ role: "user", content: text }] });
      return handleCustomerMessage(ctx, state, text, ports);
    },
  };
});
vi.mock("@/lib/agent/compose", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/compose")>()), createSarvamComposer: () => async () => null }));

import { GET, POST } from "@/app/api/admin/eval/route";
import { setPoolForTests } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { istDay } from "@/lib/eval/ops-budget";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool | null = null;
const today = () => istDay(new Date());
const get = (q: string) => GET(new Request(`http://localhost/api/admin/eval?${q}`));
const SAVED = { ...process.env };

beforeAll(async () => {
  const p = new Pool({ connectionString: URL_, max: 4, connectionTimeoutMillis: 2000 });
  try {
    await p.query("SELECT 1");
    await migrate(p);
    pool = p;
    setPoolForTests(p);
  } catch (e) {
    console.warn(`[eval.route-ops] budget tests skip: Postgres at ${URL_} unreachable (${(e as Error).message})`);
    await p.end().catch(() => {});
  }
});
afterAll(async () => {
  if (pool) {
    await pool.query("DELETE FROM eval_ops_spend WHERE day = $1", [today()]);
    setPoolForTests(null);
    await pool.end();
  }
});
beforeEach(async () => {
  h.session = null;
  h.converserOpts.length = 0;
  h.costPerCall = 0.01;
  process.env.CRON_SECRET = "test-secret-123";
  process.env.SARVAM_API_KEY = "test-key-not-real";
  delete process.env.EVAL_OPS_DAILY_INR;
  if (pool) await pool.query("DELETE FROM eval_ops_spend WHERE day = $1", [today()]);
});
afterEach(() => {
  for (const k of ["CRON_SECRET", "SARVAM_API_KEY", "EVAL_OPS_DAILY_INR"]) {
    if (SAVED[k] === undefined) delete process.env[k];
    else process.env[k] = SAVED[k];
  }
});

describe("GET auth: ?secret= or the ops session", () => {
  it("401 without either; 404 when nothing is configured and nobody is signed in", async () => {
    expect((await get("mode=rules")).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await get("mode=rules")).status).toBe(404);
  });

  it("a wrong ?secret= is refused even with a session", async () => {
    h.session = { user: "ritu", exp: 9e9 };
    expect((await get("mode=rules&secret=wrong")).status).toBe(401);
  });

  it("the secret still works and is not budgeted", async () => {
    const res = await get("mode=rules&split=kartik&limit=1&secret=test-secret-123");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.budget).toBeUndefined();
    expect(body.triggered_by).toBeUndefined();
  });

  it("a session can run a rules eval with no model and no budget", async () => {
    h.session = { user: "ritu", exp: 9e9 };
    delete process.env.CRON_SECRET; // the console path works even where no secret is configured
    const res = await get("mode=rules&split=kartik&limit=2&summary=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ engine: "rules", triggered_by: "ritu", total: 17 });
    expect(body.budget).toBeUndefined();
    expect(body.lines).toHaveLength(2);
    expect(body.lines[0]).toMatch(/^(PASS|FAIL) kc_en_outoftown \[no_write\/en\] 0 calls ₹0\.000/);
    expect(body.passed).toMatch(/^\d\/2$/);
  });

  it("POST still takes only the bearer secret", async () => {
    h.session = { user: "ritu", exp: 9e9 };
    const res = await POST(new Request("http://localhost/api/admin/eval", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "rules" }) }));
    expect(res.status).toBe(401);
  });

  it("engine=conductor needs the model key", async () => {
    delete process.env.SARVAM_API_KEY;
    expect((await get("engine=conductor&split=kartik&limit=1&secret=test-secret-123")).status).toBe(503);
  });
});

describe("engine=conductor on the session's daily budget", () => {
  it("builds the conductor's model call per conversation, counts its cost and charges today's budget", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "ritu", exp: 9e9 };
    const res = await get("engine=conductor&mode=rules&split=kartik&ids=kc_en_ja_alles_gut,kc_hi_why&summary=1&tx=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(h.converserOpts).toHaveLength(2);
    expect(h.converserOpts[0].apiKey).toBe("test-key-not-real");
    expect(body.engine).toBe("conductor");
    expect(body.lines).toHaveLength(2);
    // 10 + 4 customer turns, one converse call each.
    expect(body.usage.calls).toBe(14);
    expect(body.usage.costInr).toBeCloseTo(0.14);
    expect(body.budget).toMatchObject({ day: today(), cap_inr: 40, run_allowance_inr: 5 });
    expect(body.budget.spent_inr).toBeCloseTo(0.14);
    expect(body.budget.remaining_inr).toBeCloseTo(39.86);
    expect(body.results[0].transcript.length).toBeGreaterThan(10);
    const row = (await pool!.query("SELECT spent_inr::float AS s, reserved_inr::float AS r, runs FROM eval_ops_spend WHERE day = $1", [today()])).rows[0];
    expect(row.s).toBeCloseTo(0.14);
    expect(row).toMatchObject({ r: 0, runs: 1 });
  });

  it("refuses with a clear JSON error once today's budget is spent (and builds no model call)", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "ritu", exp: 9e9 };
    process.env.EVAL_OPS_DAILY_INR = "2";
    await pool!.query("INSERT INTO eval_ops_spend(day, spent_inr) VALUES ($1, 1.9)", [today()]);
    const res = await get("engine=conductor&split=kartik&limit=1");
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toMatchObject({ error: "daily_budget_spent", cap_inr: 2 });
    expect(body.message).toMatch(/budget .* is spent/);
    expect(h.converserOpts).toHaveLength(0);
    // The secret is not counted against it.
    expect((await get("engine=conductor&split=kartik&ids=kc_call4_happy&secret=test-secret-123")).status).toBe(200);
  });

  it("stops starting conversations when the run's share is nearly used; the rest come back as pending", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "ritu", exp: 9e9 };
    process.env.EVAL_OPS_DAILY_INR = "1";
    h.costPerCall = 0.2;
    const res = await get("engine=conductor&mode=rules&split=kartik&limit=5&conc=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.budget_stopped).toBeTruthy();
    expect(body.pending_ids.length).toBeGreaterThan(0);
    expect(body.results.length).toBeLessThan(5);
    // The overshoot is bounded by the conversation that was in flight.
    expect(body.budget.spent_inr).toBeLessThan(1 + 0.2 * 11);
    // And the day is now spent.
    expect((await get("engine=conductor&split=kartik&limit=1")).status).toBe(429);
  });
});
