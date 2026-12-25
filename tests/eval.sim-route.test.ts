// /api/admin/sim: auth (secret or ops session), the daily budget, card selection and the response
// shape. Every model is a fake (customer, conductor, understander): no network.
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: null as null | { user: string; exp: number }, converserBuilt: 0, customerCalls: 0, costPerCall: 0.01 }));
vi.mock("@/lib/auth", () => ({ getSession: async () => h.session }));
vi.mock("@/lib/agent/conductor/converse", () => ({
  CONDUCTOR_MODELS: ["deepseekv4.1-flash-1214", "glm5.3"],
  conductorModel: (m?: string | null) => m ?? "deepseekv4.1-flash-1214",
  createSarvamConverser: (opts: { onUsage?: (u: unknown) => void }) => {
    h.converserBuilt++;
    return async () => {
      opts.onUsage?.({ model: "m", inputTokens: 1500, outputTokens: 120, costInr: h.costPerCall, latencyMs: 5 });
      return null;
    };
  },
}));
vi.mock("@/lib/agent/conductor/conductor", async () => {
  const { handleCustomerMessage } = await import("@/lib/agent/engine");
  return {
    conductorTurn: async (ctx: import("@/lib/agent/types").AgentContext, state: import("@/lib/agent/types").AgentState, text: string, ports: import("@/lib/agent/types").AgentPorts) => {
      await ports.converse?.({ channel: ctx.channel ?? "chat", system: "s", messages: [{ role: "user", content: text }] });
      return handleCustomerMessage(ctx, state, text, ports);
    },
  };
});
vi.mock("@/lib/agent/llm", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/llm")>()), createSarvamUnderstander: () => async () => null }));
// The customer model: asks why, then wants tomorrow evening, then says yes, then is done.
vi.mock("@/lib/eval/chat", () => ({
  createSarvamChat: (opts: { onUsage?: (u: unknown) => void }) => async (req: { messages: { role: string }[] }) => {
    h.customerCalls++;
    opts.onUsage?.({ model: "m", inputTokens: 400, outputTokens: 20, costInr: h.costPerCall, latencyMs: 5 });
    const mine = req.messages.filter((m) => m.role === "assistant").length;
    const lines = ["why are you calling?", "tomorrow evening please", "yes"];
    return JSON.stringify(mine < lines.length ? { say: lines[mine], done: false } : { say: "thanks, bye", done: true });
  },
}));

import { GET, POST, maxDuration } from "@/app/api/admin/sim/route";
import { setPoolForTests } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { istDay } from "@/lib/eval/ops-budget";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool | null = null;
const today = () => istDay(new Date());
const get = (q: string) => GET(new Request(`http://localhost/api/admin/sim?${q}`));
const SAVED = { ...process.env };

beforeAll(async () => {
  const p = new Pool({ connectionString: URL_, max: 4, connectionTimeoutMillis: 2000 });
  try {
    await p.query("SELECT 1");
    await migrate(p);
    pool = p;
    setPoolForTests(p);
  } catch (e) {
    console.warn(`[eval.sim-route] budget tests skip: Postgres at ${URL_} unreachable (${(e as Error).message})`);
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
  h.converserBuilt = 0;
  h.customerCalls = 0;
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

describe("/api/admin/sim auth and input", () => {
  it("401 without a secret or a session, 404 when nothing is configured; POST takes the bearer only", async () => {
    expect((await get("limit=1")).status).toBe(401);
    expect((await get("limit=1&secret=nope")).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await get("limit=1")).status).toBe(404);
    h.session = { user: "ritu", exp: 9e9 };
    expect((await POST(new Request("http://localhost/api/admin/sim", { method: "POST", body: "{}" }))).status).toBe(404);
    expect(maxDuration).toBe(60);
  });

  it("needs the model key (the customer is a model), refuses unknown cards and oversized batches", async () => {
    expect((await get("limit=7&secret=test-secret-123")).status).toBe(400);
    expect((await get("cards=p99_nobody&secret=test-secret-123")).status).toBe(400);
    delete process.env.SARVAM_API_KEY;
    expect((await get("limit=1&secret=test-secret-123")).status).toBe(503);
  });

  it("with the secret: runs the cards, one line each, transcripts on request, not budgeted", async () => {
    const res = await get("cards=p02_why_calling_twice,p19_one_word&secret=test-secret-123&tx=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.engine).toBe("conductor");
    expect(h.converserBuilt).toBe(2);
    expect(body.lines).toHaveLength(2);
    expect(body.lines[0]).toMatch(/^(PASS|FAIL) p02_why_calling_twice \[voice\/en\] → /);
    expect(body.results[0].transcript[1]).toBe("C: why are you calling?");
    expect(body.passed).toMatch(/^\d\/2$/);
    expect(body.usage.customer_inr).toBeGreaterThan(0);
    expect(body.usage.agent_inr).toBeGreaterThan(0);
    expect(body.budget).toBeUndefined();
  });

  it("summary=1 is lines only; engine=rules builds no conductor call; channel overrides the card", async () => {
    const body = await (await get("cards=p19_one_word&secret=test-secret-123&summary=1&engine=rules&channel=voice")).json();
    expect(body.results).toBeUndefined();
    expect(body.lines[0]).toMatch(/p19_one_word \[voice\/en\]/);
    expect(h.converserBuilt).toBe(0);
  });
});

describe("/api/admin/sim on the session's daily budget", () => {
  it("charges the customer and agent calls to today's budget", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "fatima", exp: 9e9 };
    const res = await get("cards=p19_one_word&summary=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.triggered_by).toBe("fatima");
    expect(body.budget.spent_inr).toBeCloseTo(body.usage.total_inr);
    expect(body.budget.spent_inr).toBeGreaterThan(0);
  });

  it("refuses once today's budget is spent", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "fatima", exp: 9e9 };
    process.env.EVAL_OPS_DAILY_INR = "1";
    await pool!.query("INSERT INTO eval_ops_spend(day, spent_inr) VALUES ($1, 1)", [today()]);
    const res = await get("limit=1");
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("daily_budget_spent");
    expect(h.customerCalls).toBe(0);
  });

  it("stops new runs near the run's share and returns them as pending", async ({ skip }) => {
    if (!pool) skip();
    h.session = { user: "fatima", exp: 9e9 };
    process.env.EVAL_OPS_DAILY_INR = "0.5";
    h.costPerCall = 0.1;
    const body = await (await get("offset=0&limit=4&conc=1&summary=1")).json();
    expect(body.budget_stopped).toBeTruthy();
    expect(body.pending_ids.length).toBeGreaterThan(0);
  });
});
