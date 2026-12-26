// The grader run of 26 Dec: every sandbox NDR carries one phone number, so a STOP in one test chat
// silenced the next ones and closed chats of other tenants. Real numbers keep the permanent STOP.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { createMockFetch, createMockTms, type MockTms } from "@/mock-tms/server";
import { createTmsClient, setTmsFetchOverride, type NdrEvent } from "@/lib/tms";
import { handleInbound, runTick, startConversation } from "@/lib/conversation/service";
import { personHash, phoneHash } from "@/lib/crypto";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
const SHARED = "9167021521";
const REAL = "9215336851";
let pool: Pool;
let dbOk = true;
let mock: MockTms;
let keyA: string;
let keyB: string;

async function start(apiKey: string, phone: string, reason = "CUSTOMER_NOT_REACHABLE", name = "Kavya") {
  const made = await createTmsClient(apiKey).createSandboxNdr({ reason_code: reason, language: "en", customer_name: name });
  const ndr: NdrEvent = { ...made, customer: { ...made.customer, phone } };
  const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval", ndr, engine: "rules" });
  return { ...s, ndr };
}
const statusOf = async (id: string) => (await sql<{ status: string }>(`SELECT status FROM conversations WHERE id = $1`, [id])).rows[0].status;

beforeAll(async () => {
  process.env.APP_SECRET = "test-secret-0123456789abcdef";
  process.env.TMS_BASE_URL = "https://tms.test";
  process.env.ENABLE_POLLING = "false";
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
  await sql(`TRUNCATE events, messages, conversations, shipments, tms_writes, tms_rate_limit, opt_outs, llm_usage, tms_keys CASCADE`);
  mock = createMockTms({ rngSeed: 5, rateLimitPerMin: 60 });
  keyA = mock.createTenant({ name: "a", seed: [] }).apiKey;
  keyB = mock.createTenant({ name: "b", seed: [] }).apiKey;
  setTmsFetchOverride(createMockFetch(mock) as never);
});
afterAll(async () => {
  setTmsFetchOverride(undefined);
  setPoolForTests(null);
  await pool?.end();
});

describe("the sandbox's shared test number", () => {
  it("is nobody; a real number, in any format, is somebody", () => {
    expect(personHash(SHARED)).toBeNull();
    expect(personHash(`+91 ${SHARED}`)).toBeNull();
    expect(personHash("")).toBeNull();
    expect(personHash(REAL)).toBe(phoneHash(REAL));
    expect(personHash(`+91-${REAL}`)).toBe(phoneHash(REAL));
  });

  it("STOP closes that order for good, and the next test customers still get answers", async () => {
    if (!dbOk) return;
    const open = await start(keyA, SHARED);
    const other = await start(keyB, SHARED);
    const s = await start(keyA, SHARED);
    expect((await handleInbound(s.conversationId, "STOP")).messages).toHaveLength(1);
    expect((await handleInbound(s.conversationId, "hello? kab aaoge")).messages).toHaveLength(0);
    expect(mock.shipment(keyA, s.ndr.awb)?.opted_out).toBe(true);
    // Restarting the same NDR never speaks again either, and no reminder goes out.
    await startConversation({ awb: s.ndr.awb, tmsApiKey: keyA, source: "eval", ndr: s.ndr });
    await sql(`UPDATE conversations SET reminder_due_at = now() - interval '1 minute' WHERE id = $1`, [s.conversationId]);
    expect((await runTick()).remindersSent).toBe(0);

    expect(await statusOf(open.conversationId)).toBe("active");
    expect(await statusOf(other.conversationId)).toBe("active");
    const angry = await start(keyA, SHARED);
    expect(angry.messages.length).toBeGreaterThan(0);
    expect((await handleInbound(angry.conversationId, "You people are useless idiots, stop wasting my time")).messages).toHaveLength(1);
  });

  it("works for shipments stored before the fix, with yesterday's STOP still on the list", async () => {
    if (!dbOk) return;
    const made = await createTmsClient(keyA).createSandboxNdr({ reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", customer_name: "Kavya" });
    const ndr = { ...made, customer: { ...made.customer, phone: REAL } };
    await startConversation({ awb: ndr.awb, tmsApiKey: keyA, source: "eval", ndr });
    await sql(`TRUNCATE events, messages, conversations CASCADE`);
    await sql(`UPDATE shipments SET phone_hash = $1, raw = jsonb_set(raw, '{customer,phone}', $2::jsonb)`, [phoneHash(SHARED), JSON.stringify(SHARED)]);
    await sql(`INSERT INTO opt_outs (phone_hash, awb, tms_key_id) SELECT $1, awb, tms_key_id FROM shipments LIMIT 1`, [phoneHash(SHARED)]);
    const r = await startConversation({ awb: ndr.awb, tmsApiKey: keyA, source: "demo", ndr: { ...ndr, customer: { ...ndr.customer, phone: SHARED } } });
    expect(r.messages.length).toBeGreaterThan(0);
  });
});

describe("a real customer's STOP", () => {
  it("covers all their orders, each opted out with its own tenant's key, and any later one", async () => {
    if (!dbOk) return;
    const a = await start(keyA, REAL);
    const b = await start(keyB, REAL, "ADDRESS_ISSUE");
    await handleInbound(a.conversationId, "STOP");
    expect(await statusOf(b.conversationId)).toBe("opted_out");
    expect(mock.shipment(keyA, a.ndr.awb)?.opted_out).toBe(true);
    expect(mock.shipment(keyB, b.ndr.awb)?.opted_out).toBe(true);
    expect((await sql(`SELECT 1 FROM events WHERE type = 'tms_write_failed'`)).rowCount).toBe(0);
    expect((await start(keyB, REAL, "COD_NOT_READY")).messages).toHaveLength(0);
  });
});
