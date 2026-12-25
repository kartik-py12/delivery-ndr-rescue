// The conductor through the real service, Postgres and a mock TMS: engine choice at the start, the
// unchanged opening, history handed to the model (without the new message), one write on a confirmed
// read-back, and the rules engine when no model is configured. Fake model and fake guard; no network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { createMockFetch, createMockTms, type MockTms } from "@/mock-tms/server";
import { createTmsClient, setTmsFetchOverride } from "@/lib/tms";
import { handleInbound, resolveEngine, setConverserFactoryForTests, startConversation } from "@/lib/conversation/service";
import { setConductorDepsForTests } from "@/lib/agent/conductor/conductor";
import type { ConverseInput, ModelTurn } from "@/lib/agent/conductor/contract";
import type { AgentState } from "@/lib/agent/types";
import { POST as evalCreate } from "@/app/api/eval/conversations/route";
import { fakeGuard } from "./conductor.fakes";

// The route calls next/server's connection(), which needs a request scope; outside Next it is a no-op here.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool;
let dbOk = true;
let mock: MockTms;
let apiKey: string;
const savedEngine = process.env.AGENT_ENGINE;

async function newNdr(reason = "CUSTOMER_NOT_REACHABLE", language = "en", name = "Asha Verma") {
  return createTmsClient(apiKey).createSandboxNdr({ reason_code: reason, language, customer_name: name });
}

async function stateOf(id: string): Promise<AgentState> {
  const { rows } = await sql<{ state: AgentState }>(`SELECT state FROM conversations WHERE id = $1`, [id]);
  return rows[0].state;
}

/** The first bookable date and slot the prompt lists (the service runs on the real clock). */
function firstBookable(i: ConverseInput): { date: string; slot: "morning" | "afternoon" | "evening" } {
  const m = /^- (\d{4}-\d{2}-\d{2}) = [^:]+: (morning|afternoon|evening)/m.exec(i.system)!;
  return { date: m[1], slot: m[2] as "morning" | "afternoon" | "evening" };
}

beforeAll(async () => {
  process.env.APP_SECRET = "test-secret-0123456789abcdef";
  process.env.TMS_BASE_URL = "https://tms.test";
  delete process.env.SARVAM_API_KEY;
  pool = new Pool({ connectionString: URL_ });
  try {
    await pool.query("SELECT 1");
  } catch {
    dbOk = false;
    return;
  }
  setPoolForTests(pool);
  process.env.DATABASE_URL = URL_;
  await migrate(pool);
});

beforeEach(async () => {
  if (!dbOk) return;
  delete process.env.AGENT_ENGINE;
  await sql(`TRUNCATE events, messages, conversations, shipments, tms_writes, tms_rate_limit, opt_outs, llm_usage, tms_keys CASCADE`);
  mock = createMockTms({ rngSeed: 11, rateLimitPerMin: 60 });
  apiKey = mock.createTenant({ name: "conductor", seed: [] }).apiKey;
  setTmsFetchOverride(createMockFetch(mock) as never);
});

afterEach(() => {
  setConverserFactoryForTests(null);
  setConductorDepsForTests(null);
  if (savedEngine === undefined) delete process.env.AGENT_ENGINE;
  else process.env.AGENT_ENGINE = savedEngine;
});

afterAll(async () => {
  setTmsFetchOverride(undefined);
  setPoolForTests(null);
  await pool?.end();
});

describe("engine choice", () => {
  it("defaults to the conductor; AGENT_ENGINE=rules switches back; an explicit choice wins", () => {
    expect(resolveEngine()).toBe("conductor");
    expect(resolveEngine("bogus")).toBe("conductor");
    process.env.AGENT_ENGINE = "rules";
    expect(resolveEngine()).toBe("rules");
    expect(resolveEngine("conductor")).toBe("conductor");
    delete process.env.AGENT_ENGINE;
    expect(resolveEngine("rules")).toBe("rules");
  });

  it("is stored in the state at the start, and the opening is the same for both brains", async () => {
    if (!dbOk) return;
    const a = await newNdr();
    const b = await newNdr();
    const rules = await startConversation({ awb: a.awb, tmsApiKey: apiKey, source: "eval", engine: "rules" });
    const cond = await startConversation({ awb: b.awb, tmsApiKey: apiKey, source: "eval" });
    expect((await stateOf(rules.conversationId)).engine).toBe("rules");
    expect((await stateOf(cond.conversationId)).engine).toBe("conductor");
    const norm = (msgs: { text: string }[], awb: string) => msgs.map((m) => m.text.split(awb.slice(-4)).join("XXXX"));
    expect(norm(cond.messages, b.awb)).toEqual(norm(rules.messages, a.awb));
  });

  it("the eval create endpoint accepts an optional engine", async () => {
    if (!dbOk) return;
    process.env.ENABLE_EVAL_HOOKS = "true";
    try {
      const ndr = await newNdr();
      const res = await evalCreate(new Request("http://localhost/api/eval/conversations", { method: "POST", body: JSON.stringify({ awb: ndr.awb, tms_api_key: apiKey, engine: "conductor" }) }));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { conversation_id: string };
      expect((await stateOf(body.conversation_id)).engine).toBe("conductor");
      const bad = await evalCreate(new Request("http://localhost/api/eval/conversations", { method: "POST", body: JSON.stringify({ awb: ndr.awb, tms_api_key: apiKey, engine: "gpt" }) }));
      expect(bad.status).toBe(400);
    } finally {
      delete process.env.ENABLE_EVAL_HOOKS;
    }
  });
});

describe("a conductor conversation through the service", () => {
  it("gives the model the history (not the new message twice), books once on a confirmed read-back", async () => {
    if (!dbOk) return;
    const inputs: ConverseInput[] = [];
    const answers: ((i: ConverseInput) => ModelTurn)[] = [
      (i) => {
        const b = firstBookable(i);
        return { reply: `Sure, ${b.slot} on that day works. Shall I book it?`, language: "en", action: { kind: "propose_reattempt", date: b.date, slot: b.slot } };
      },
      () => ({ reply: "", language: "en", action: { kind: "confirm" } }),
    ];
    setConverserFactoryForTests(() => async (i) => {
      inputs.push(i);
      return answers[inputs.length - 1](i);
    });
    setConductorDepsForTests({ guard: fakeGuard() });

    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "en", "Asha Verma");
    const start = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval", engine: "conductor" });
    const r1 = await handleInbound(start.conversationId, "whenever is earliest, I'm Asha");
    expect(r1.messages).toHaveLength(1);
    expect(r1.messages[0].text).toMatch(/Shall I book it\?/);
    const s1 = await stateOf(start.conversationId);
    expect(s1.pending?.type).toBe("reattempt");
    expect(s1.readBackLive).toBe(true);
    expect(mock.shipment(apiKey, ndr.awb)?.next_attempt).toBeNull();

    // Turn 1: the opening, then the new message once, masked.
    const m1 = inputs[0].messages;
    expect(m1[0].role).toBe("assistant");
    expect(m1[0].content).toBe(start.messages.map((m) => m.text).join("\n").split("Asha").join("<NAME_1>"));
    expect(m1[m1.length - 1]).toEqual({ role: "user", content: "whenever is earliest, I'm <NAME_1>" });
    expect(JSON.stringify(inputs[0])).not.toContain("Asha");

    const r2 = await handleInbound(start.conversationId, "yes");
    expect(r2.messages[0].text).toMatch(/^Done! ✅/);
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.next_attempt).toEqual({ date: s1.pending && s1.pending.type === "reattempt" ? s1.pending.date : "", slot: s1.pending && s1.pending.type === "reattempt" ? s1.pending.slot : "" });
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    // Turn 2's history ends with the agent's read-back, then the new "yes".
    const m2 = inputs[1].messages;
    expect(m2[m2.length - 2]).toEqual({ role: "assistant", content: r1.messages[0].text });
    expect(m2[m2.length - 1]).toEqual({ role: "user", content: "yes" });

    const ev = await sql<{ payload: { kind: string } }>(`SELECT payload FROM events WHERE conversation_id = $1 AND type = 'decision'`, [start.conversationId]);
    expect(ev.rows.map((r) => r.payload.kind)).toEqual(expect.arrayContaining(["conductor_turn", "confirmation_requested", "write_requested", "write_succeeded"]));
    expect(JSON.stringify(ev.rows)).not.toContain("Asha");
  });

  it("without a model (no key) a conductor conversation is answered by the rules engine", async () => {
    if (!dbOk) return;
    const ndr = await newNdr();
    const start = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval", engine: "conductor" });
    const r = await handleInbound(start.conversationId, "tomorrow evening");
    expect(r.messages.length).toBeGreaterThan(0);
    expect((await stateOf(start.conversationId)).engine).toBe("conductor");
  });

  it("a rules conversation never calls the model", async () => {
    if (!dbOk) return;
    let calls = 0;
    setConverserFactoryForTests(() => async () => {
      calls++;
      return null;
    });
    const ndr = await newNdr();
    const start = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval", engine: "rules" });
    await handleInbound(start.conversationId, "tomorrow evening");
    expect(calls).toBe(0);
  });
});
