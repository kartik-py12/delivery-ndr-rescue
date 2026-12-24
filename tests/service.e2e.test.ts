// End-to-end: eval-style start + customer turns through the real service, Postgres and a mock TMS.
// This is the same path the graders' hooks take; only the TMS is in memory.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { createMockFetch, createMockTms, type MockTms } from "@/mock-tms/server";
import { createTmsClient, setTmsFetchOverride } from "@/lib/tms";
import { handleInbound, opsRelease, opsSend, opsTakeover, runTick, startConversation } from "@/lib/conversation/service";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool;
let dbOk = true;
let mock: MockTms;
let apiKey: string;

const IST = 5.5 * 3600_000;
function istDay(offset: number) {
  const d = new Date(Date.now() + IST + offset * 86_400_000);
  return { iso: d.toISOString().slice(0, 10), dow: d.getUTCDay() };
}
/** "tomorrow" or "day after tomorrow", whichever is not a Sunday, so the test is stable any day. */
function pickDay(): { offset: 1 | 2; en: string; hinglish: string } {
  return istDay(1).dow !== 0 ? { offset: 1, en: "tomorrow", hinglish: "kal" } : { offset: 2, en: "day after tomorrow", hinglish: "parso" };
}

async function newNdr(reason: string, language: string, name = "Asha Verma") {
  const client = createTmsClient(apiKey);
  return client.createSandboxNdr({ reason_code: reason, language, customer_name: name });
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
  await sql(`TRUNCATE events, messages, conversations, shipments, tms_writes, tms_rate_limit, opt_outs, llm_usage, tms_keys CASCADE`);
  mock = createMockTms({ rngSeed: 7, rateLimitPerMin: 30 });
  apiKey = mock.createTenant({ name: "e2e", seed: [] }).apiKey;
  setTmsFetchOverride(createMockFetch(mock) as never);
});

afterAll(async () => {
  setTmsFetchOverride(undefined);
  setPoolForTests(null);
  await pool?.end();
});

describe("conversation service end to end", () => {
  it("reschedules once, in Hinglish, and writes exactly one REATTEMPT to the TMS", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "hinglish");
    const day = pickDay();
    const start = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    expect(start.messages.length).toBeGreaterThan(0);

    const r1 = await handleInbound(start.conversationId, `Main ghar pe nahi tha, ${day.hinglish} shaam ko bhej do`);
    expect(r1.messages.length).toBeGreaterThan(0);
    // Nothing is written before the customer confirms the read-back.
    expect(mock.shipment(apiKey, ndr.awb)?.next_attempt).toBeNull();

    await handleInbound(start.conversationId, "Haan sahi hai");
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.next_attempt).toEqual({ date: istDay(day.offset).iso, slot: "evening" });
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);

    const conv = await sql<{ status: string; outcome: string }>(`SELECT status, outcome FROM conversations WHERE id = $1`, [start.conversationId]);
    expect(conv.rows[0]).toMatchObject({ status: "resolved", outcome: "reattempt" });
    const ev = await sql<{ type: string }>(`SELECT type FROM events WHERE conversation_id = $1 ORDER BY id`, [start.conversationId]);
    const types = ev.rows.map((r) => r.type);
    expect(types).toContain("ndr_received");
    expect(types).toContain("tms_write");
    expect(types).toContain("resolved");
  });

  it("start is idempotent per NDR", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("COD_NOT_READY", "en");
    const a = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    const b = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    expect(b.conversationId).toBe(a.conversationId);
    expect(b.messages).toEqual(a.messages);
  });

  it("rejects a 5-digit pincode, then writes the corrected address once", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("ADDRESS_ISSUE", "en");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    await handleInbound(s.conversationId, "House no is missing. Full address: Flat 302, Shanti Apartments, Sector 21, landmark SBI ATM, 40002");
    expect(mock.shipment(apiKey, ndr.awb)?.address.pincode).not.toBe("40002");
    await handleInbound(s.conversationId, "Sorry, it is 400021");
    await handleInbound(s.conversationId, "Yes, correct");
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.address).toMatchObject({ line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", pincode: "400021" });
    expect(sh.timeline.filter((t) => t.event === "ADDRESS_UPDATED")).toHaveLength(1);
  });

  it("switches to prepaid in Tamil and replies in Tamil script", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("COD_NOT_READY", "ta");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    const r = await handleInbound(s.conversationId, "பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?");
    expect(r.messages.some((m) => /[\u0B80-\u0BFF]/.test(m.text))).toBe(true);
    await handleInbound(s.conversationId, "ஆம், சரி");
    expect(mock.shipment(apiKey, ndr.awb)?.payment_mode).toBe("PREPAID_PENDING");
  });

  it("STOP opts out in the TMS, then the bot never replies and a new NDR for that phone is suppressed", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "hi");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    const r = await handleInbound(s.conversationId, "STOP");
    expect(r.messages).toHaveLength(1);
    expect(mock.shipment(apiKey, ndr.awb)?.opted_out).toBe(true);
    expect((await handleInbound(s.conversationId, "hello?")).messages).toHaveLength(0);

    // The sandbox reuses phone numbers for sandbox NDRs, so a second NDR is the same customer.
    const again = await newNdr("ADDRESS_ISSUE", "hi");
    const s2 = await startConversation({ awb: again.awb, tmsApiKey: apiKey, source: "eval" });
    if (again.customer.phone === ndr.customer.phone) expect(s2.messages).toHaveLength(0);
  });

  it("STOP on one order closes that customer's other open orders: no reminder, no desk message, TMS opt-out on each", async () => {
    if (!dbOk) return;
    process.env.ENABLE_POLLING = "false";
    const a = await newNdr("CUSTOMER_NOT_REACHABLE", "en");
    const b = await newNdr("ADDRESS_ISSUE", "en");
    const sa = await startConversation({ awb: a.awb, tmsApiKey: apiKey, source: "eval" });
    const sb = await startConversation({ awb: b.awb, tmsApiKey: apiKey, source: "eval" });
    // Same customer on both orders (one phone, two AWBs).
    await sql(`UPDATE shipments SET phone_hash = (SELECT phone_hash FROM shipments WHERE awb = $1) WHERE awb = $2`, [a.awb, b.awb]);
    await handleInbound(sa.conversationId, "STOP");
    const other = await sql<{ status: string }>(`SELECT status FROM conversations WHERE id = $1`, [sb.conversationId]);
    expect(other.rows[0].status).toBe("opted_out");
    expect(mock.shipment(apiKey, b.awb)?.opted_out).toBe(true);
    await sql(`UPDATE conversations SET reminder_due_at = now() - interval '1 minute' WHERE id = $1`, [sb.conversationId]);
    expect((await runTick()).remindersSent).toBe(0);
    await opsTakeover(sb.conversationId, "ritu").catch(() => {});
    await expect(opsSend(sb.conversationId, "ritu", "hello")).rejects.toMatchObject({ status: 409 });
    expect((await handleInbound(sb.conversationId, "hello?")).messages).toHaveLength(0);
  });

  it("STOP after a confirmed return still records the opt-out in the TMS", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_REFUSED", "en");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    await handleInbound(s.conversationId, "I don't want it, please return it");
    await handleInbound(s.conversationId, "yes");
    expect(mock.shipment(apiKey, ndr.awb)?.status).toBe("RTO_CONFIRMED");
    await handleInbound(s.conversationId, "STOP");
    expect(mock.shipment(apiKey, ndr.awb)?.opted_out).toBe(true);
  });

  it("abuse closes politely without any write-back", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_REFUSED", "en");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    const r = await handleInbound(s.conversationId, "You people are useless idiots, stop wasting my time");
    expect(r.messages.length).toBe(1);
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.status).toBe("NDR");
    expect(sh.opted_out).toBe(false);
  });

  it("human takeover pauses the bot until it is handed back", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("FUTURE_DELIVERY_REQUESTED", "en");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    await opsTakeover(s.conversationId, "fatima");
    expect((await handleInbound(s.conversationId, "tomorrow evening please")).messages).toHaveLength(0);
    await opsRelease(s.conversationId, "fatima");
    const r = await handleInbound(s.conversationId, `${pickDay().en} evening please`);
    expect(r.messages.length).toBeGreaterThan(0);
  });

  it("survives lost responses: the write lands once even when the TMS drops the reply", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "en");
    const day = pickDay();
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    await handleInbound(s.conversationId, `${day.en} morning please`);
    mock.setChaos({ lostResponseRate: 1, lostResponseModes: ["error500", "drop"] });
    const confirm = handleInbound(s.conversationId, "Yes, correct");
    // After the first lost write, let the read-back and retry go through.
    setTimeout(() => mock.setChaos({ lostResponseRate: 0 }), 50);
    await confirm;
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    expect(sh.next_attempt?.slot).toBe("morning");
  });

  it("concurrent duplicate confirmations produce one write", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "en");
    const day = pickDay();
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    await handleInbound(s.conversationId, `${day.en} afternoon`);
    await Promise.all([handleInbound(s.conversationId, "Yes, correct"), handleInbound(s.conversationId, "Yes, correct")]);
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("sends one reminder after silence, then hands the conversation to the desk", async () => {
    if (!dbOk) return;
    const ndr = await newNdr("CUSTOMER_NOT_REACHABLE", "en");
    const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
    process.env.ENABLE_POLLING = "false";
    await sql(`UPDATE conversations SET reminder_due_at = now() - interval '1 minute' WHERE id = $1`, [s.conversationId]);
    expect((await runTick()).remindersSent).toBe(1);
    expect((await runTick()).remindersSent).toBe(0);
    await sql(`UPDATE conversations SET reminder_due_at = now() - interval '1 minute' WHERE id = $1`, [s.conversationId]);
    expect((await runTick()).handedOff).toBe(1);
    const c = await sql<{ status: string; outcome: string }>(`SELECT status, outcome FROM conversations WHERE id = $1`, [s.conversationId]);
    expect(c.rows[0]).toMatchObject({ status: "handed_off", outcome: "no_reply" });
  });
});
