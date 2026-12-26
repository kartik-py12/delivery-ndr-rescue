// Judge mode when the TMS sandbox cannot create an NDR. On 26 Dec the real sandbox answered 500 on
// POST /v1/sandbox/ndr for hours while every read worked, so every "Start a chat" failed with
// "Something went wrong". The demo now falls back to a real open NDR from the live tenant's feed.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { createMockFetch, createMockTms, type MockTms } from "@/mock-tms/server";
import { setTmsFetchOverride } from "@/lib/tms";
import { runTick, ServiceError, startDemoConversation } from "@/lib/conversation/service";
import { serviceError } from "@/lib/ops/http";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool;
let dbOk = true;
let mock: MockTms;
let sandboxStatus = 0; // 0 = sandbox create works; otherwise the status POST /v1/sandbox/ndr answers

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
  process.env.TMS_API_KEY = mock.createTenant({ name: "live" }).apiKey;
  sandboxStatus = 0;
  const inner = createMockFetch(mock);
  setTmsFetchOverride((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (sandboxStatus && url.endsWith("/v1/sandbox/ndr")) {
      return new Response(JSON.stringify({ error: { code: sandboxStatus >= 500 ? "INTERNAL" : "BAD_REASON", message: "x" } }), {
        status: sandboxStatus,
        headers: { "content-type": "application/json" },
      });
    }
    return inner(input, init);
  }) as never);
});

afterAll(async () => {
  delete process.env.TMS_API_KEY;
  setTmsFetchOverride(undefined);
  setPoolForTests(null);
  await pool?.end();
});

async function shipmentOf(conversationId: string) {
  const r = await sql<{ awb: string; ndr_id: string; reason_code: string; customer_name: string; language: string }>(
    `SELECT s.awb, s.ndr_id, s.reason_code, s.customer_name, c.language
       FROM conversations c JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb WHERE c.id = $1`,
    [conversationId],
  );
  return r.rows[0];
}

describe("judge mode when the sandbox cannot create an NDR", () => {
  it("still creates a fresh sandbox NDR when the sandbox works", async () => {
    if (!dbOk) return;
    const r = await startDemoConversation({ reasonCode: "CUSTOMER_NOT_REACHABLE", language: "en", customerName: "Priya" });
    expect((await shipmentOf(r.conversationId)).awb.startsWith("DLVSB")).toBe(true);
  });

  it("falls back to an open feed NDR with the chosen reason, greeting the visitor by name in their language", { timeout: 30_000 }, async () => {
    if (!dbOk) return;
    sandboxStatus = 500;
    const r = await startDemoConversation({ reasonCode: "ADDRESS_ISSUE", language: "hinglish", customerName: "Priya" });
    const sh = await shipmentOf(r.conversationId);
    expect(sh.awb.startsWith("DLVSB")).toBe(false);
    expect(sh.reason_code).toBe("ADDRESS_ISSUE");
    expect(sh.customer_name).toBe("Priya");
    expect(sh.language).toBe("hinglish");
    // The NDR is real and open in the TMS, so writes later go to a shipment that exists.
    expect(mock.shipment(process.env.TMS_API_KEY!, sh.awb)).toBeTruthy();
    const ev = await sql<{ type: string }>(`SELECT type FROM events WHERE awb = $1`, [sh.awb]);
    expect(ev.rows.map((e) => e.type)).toContain("sandbox_create_failed");

    // A second visitor gets a different NDR, never the first visitor's conversation.
    const r2 = await startDemoConversation({ reasonCode: "ADDRESS_ISSUE", language: "en", customerName: "Ravi" });
    expect(r2.conversationId).not.toBe(r.conversationId);
    expect((await shipmentOf(r2.conversationId)).ndr_id).not.toBe(sh.ndr_id);
  });

  it("uses the visitor's name and language even when the poller already stored that shipment", { timeout: 30_000 }, async () => {
    if (!dbOk) return;
    await runTick({ pollPages: 3, maxNewConversations: 0 });
    const stored = await sql<{ n: string }>(`SELECT count(*)::text AS n FROM shipments WHERE reason_code = 'CUSTOMER_NOT_REACHABLE'`);
    expect(Number(stored.rows[0].n)).toBeGreaterThan(0);
    sandboxStatus = 500;
    const r = await startDemoConversation({ reasonCode: "CUSTOMER_NOT_REACHABLE", language: "ta", customerName: "Meena" });
    const sh = await shipmentOf(r.conversationId);
    expect(sh.customer_name).toBe("Meena");
    expect(sh.language).toBe("ta");
    const opening = await sql<{ text: string }>(`SELECT text FROM messages WHERE conversation_id = $1 AND direction = 'out' ORDER BY id`, [r.conversationId]);
    expect(opening.rows.map((m) => m.text).join(" ")).toContain("Meena");
  });

  it("says plainly that the sandbox is down when no open NDR fits", { timeout: 30_000 }, async () => {
    if (!dbOk) return;
    sandboxStatus = 500;
    mock = createMockTms({ rngSeed: 7 });
    process.env.TMS_API_KEY = mock.createTenant({ name: "empty", seed: [] }).apiKey;
    const inner = createMockFetch(mock);
    setTmsFetchOverride((async (input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/v1/sandbox/ndr") ? new Response("{}", { status: 500 }) : inner(input, init)) as never);
    const err = await startDemoConversation({ reasonCode: "COD_NOT_READY", language: "en", customerName: "Priya" }).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceError);
    const res = serviceError(err);
    expect(res.status).toBe(503);
    expect((await res.json()).message).toMatch(/isn't creating test deliveries/);
  });

  it("does not hide a request the sandbox rejects (4xx)", async () => {
    if (!dbOk) return;
    sandboxStatus = 422;
    await expect(startDemoConversation({ reasonCode: "COD_NOT_READY", language: "en", customerName: "Priya" })).rejects.toMatchObject({ status: 422 });
  });

  it("a tick whose feed reads all fail says why instead of looking like an empty feed", { timeout: 40_000 }, async () => {
    if (!dbOk) return;
    const inner = createMockFetch(mock);
    setTmsFetchOverride((async (input: string | URL | Request, init?: RequestInit) =>
      String(input instanceof Request ? input.url : input).includes("/v1/ndr?") ? new Response("{}", { status: 500 }) : inner(input, init)) as never);
    const r = await runTick({ pollPages: 1, maxNewConversations: 0 });
    expect(r.ndrsIngested).toBe(0);
    expect(r.pollProblem?.pageErrors).toBeGreaterThan(0);
    expect(r.pollProblem?.lastError).toMatch(/TMS_UNAVAILABLE/);
  });
});
