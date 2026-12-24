import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "@/lib/db/migrate";
import { PgLedger } from "@/lib/tms/ledger";
import { PgRateLimiter } from "@/lib/tms/rateLimiter";
import { createSim } from "@/mock-tms/harness";
import { TmsClient } from "@/lib/tms/client";
import type { WriteAction } from "@/lib/tms/types";

const URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool | null = null;
let reachable = false;
let skipNote = "";

beforeAll(async () => {
  const p = new Pool({ connectionString: URL, max: 8, connectionTimeoutMillis: 2000 });
  try {
    await p.query("SELECT 1");
    await migrate(p);
    pool = p;
    reachable = true;
  } catch (e) {
    skipNote = `Postgres at ${URL} unreachable (${(e as Error).message}); start it and run the migrations to enable these tests`;
    console.warn(`[tms.pg] skipping: ${skipNote}`);
    await p.end().catch(() => {});
  }
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  if (!pool) return;
  await pool.query("DELETE FROM tms_writes WHERE tms_key_id LIKE 'pgtest%'");
  await pool.query("DELETE FROM tms_rate_limit WHERE tms_key_id LIKE 'pgtest%'");
});

const row = (key: string, awb: string, action: WriteAction) => ({ idempotencyKey: key, tenantId: "pgtest1", awb, kind: action.kind, payload: action.payload });
const R1: WriteAction = { kind: "reattempt", payload: { date: "2026-12-25", slot: "evening" } };
const R2: WriteAction = { kind: "reattempt", payload: { date: "2026-12-26", slot: "morning" } };

describe("PgLedger", () => {
  it("records the lifecycle of a write", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    const l = new PgLedger({ pool: pool! });
    expect(await l.claim(row("pgk1", "A1", R1))).toBeNull();
    expect((await l.get("pgk1"))?.status).toBe("pending");
    await l.incrementAttempts("pgk1");
    await l.markUnknown("pgk1", "500 INTERNAL");
    expect(await l.get("pgk1")).toMatchObject({ status: "unknown", attempts: 1, lastError: "500 INTERNAL", payload: R1.payload, kind: "reattempt" });
    expect((await l.listUnresolved(10)).map((r) => r.idempotencyKey)).toContain("pgk1");
    expect(await l.listUnresolved(10, Date.now() - 3600_000)).toEqual([]);
    await l.markSucceeded("pgk1", { awb: "A1", status: "REATTEMPT_SCHEDULED", payment_mode: "COD", address: { line1: "x", city: "y", pincode: "110016" }, next_attempt: { date: "2026-12-25", slot: "evening" }, opted_out: false }, 200);
    await l.markUnknown("pgk1", "late"); // never downgrades a success
    expect(await l.get("pgk1")).toMatchObject({ status: "succeeded", lastHttpStatus: 200 });
    expect((await l.get("pgk1"))?.response?.next_attempt).toEqual({ date: "2026-12-25", slot: "evening" });
    expect((await l.listByAwb("pgtest1", "A1")).length).toBe(1);
  });

  it("enforces one live reattempt per shipment across instances, but frees it after a permanent failure", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    const a = new PgLedger({ pool: pool! });
    const b = new PgLedger({ pool: pool! });
    // Two instances race to claim different reattempts for one AWB: exactly one wins.
    const res = await Promise.all([a.claim(row("pgk2", "A2", R1)), b.claim(row("pgk3", "A2", R2))]);
    expect(res.filter((r) => r === null)).toHaveLength(1);
    const winner = res[0] === null ? "pgk2" : "pgk3";
    const loser = winner === "pgk2" ? "pgk3" : "pgk2";
    expect(res.find((r) => r !== null)?.idempotencyKey).toBe(winner);
    expect(await a.get(loser)).toBeNull();
    // The same key can always re-claim its own row.
    expect(await a.claim(row(winner, "A2", winner === "pgk2" ? R1 : R2))).toBeNull();
    // A TMS refusal (e.g. SUNDAY) releases the shipment for a corrected reattempt.
    await a.markFailed(winner, 422, "SUNDAY");
    expect(await b.claim(row(loser, "A2", loser === "pgk2" ? R1 : R2))).toBeNull();
  });

  it("blocks every write after a succeeded RTO", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    const l = new PgLedger({ pool: pool! });
    expect(await l.claim(row("pgk4", "A3", { kind: "rto", payload: { reason: "refused" } }))).toBeNull();
    await l.markSucceeded("pgk4", null, 200);
    expect((await l.claim(row("pgk5", "A3", R1)))?.kind).toBe("rto");
  });

  it("drives a real TmsClient under chaos: one event per shipment", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    const sim = createSim({ seedSize: 20, mock: { errorRate: 0.1, lostResponseRate: 0.3, lostResponseModes: ["error500", "drop"] }, realIoGraceMs: 5000 });
    const client = new TmsClient({
      baseUrl: "http://mock-tms.test",
      apiKey: sim.tenant.apiKey,
      tenantId: "pgtest-client",
      limiter: sim.limiter,
      ledger: new PgLedger({ pool: pool! }),
      fetchImpl: sim.fetchImpl,
      now: sim.clock.now,
      sleep: sim.clock.sleep,
    });
    await pool!.query("DELETE FROM tms_writes WHERE tms_key_id = 'pgtest-client'");
    // Sequential here: the virtual clock's idle detection is not meant for real DB I/O.
    for (let i = 0; i < 10; i++) {
      const awb = `DLVT11${String(i).padStart(5, "0")}`;
      const out = await sim.run(client.write(awb, R1, { deadlineMs: 600_000 }));
      expect(out.ok, JSON.stringify(out)).toBe(true);
      const again = await sim.run(client.write(awb, R1));
      expect(again).toMatchObject({ ok: true, attempts: 0 });
      expect(sim.mock.shipment(sim.tenant.apiKey, awb)!.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    }
    await pool!.query("DELETE FROM tms_writes WHERE tms_key_id = 'pgtest-client'");
  });
});

describe("PgRateLimiter", () => {
  it("never grants more than the limit in a sliding window, even to concurrent instances", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    let t = Date.UTC(2026, 11, 24, 6, 30);
    const now = () => t;
    const noSleep = async () => {
      throw new Error("should not wait");
    };
    const instances = [0, 1, 2].map(() => new PgRateLimiter({ pool: pool!, limit: 5, now, sleep: noSleep }));
    const results = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => instances[i % 3].acquire("pgtest-rl", t)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(4);
    expect(rejected[0].reason).toMatchObject({ code: "RATE_BUDGET_EXHAUSTED" });

    t += 30_000;
    await expect(instances[0].acquire("pgtest-rl", t)).rejects.toMatchObject({ code: "RATE_BUDGET_EXHAUSTED" });
    t += 30_001; // the first grants are now older than 60 s
    await expect(instances[1].acquire("pgtest-rl", t)).resolves.toBeUndefined();
  });

  it("waits for the window (or a block) to clear when the deadline allows", async (ctx) => {
    if (!reachable) return ctx.skip(skipNote);
    let t = Date.UTC(2026, 11, 24, 7, 0);
    const slept: number[] = [];
    const l = new PgRateLimiter({ pool: pool!, limit: 2, now: () => t, sleep: async (ms) => void (slept.push(ms), (t += ms)) });
    await l.acquire("pgtest-rl2", t + 1000);
    await l.acquire("pgtest-rl2", t + 1000);
    await l.acquire("pgtest-rl2", t + 120_000);
    expect(slept).toEqual([60_000]);
    await l.block("pgtest-rl2", t + 10_000);
    await l.block("pgtest-rl2", t + 5_000); // an earlier block never shortens a later one
    t += 60_000 - 10_000; // window has room, but the block holds until +10 s from block time... already passed
    slept.length = 0;
    await l.acquire("pgtest-rl2", t + 120_000);
    expect(slept).toEqual([]);
    await l.block("pgtest-rl2", t + 7_000);
    await l.acquire("pgtest-rl2", t + 120_000);
    expect(slept[0]).toBe(7_000);
  });
});
