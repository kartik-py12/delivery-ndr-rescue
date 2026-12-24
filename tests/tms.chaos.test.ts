import { describe, expect, it } from "vitest";
import { createSim } from "@/mock-tms/harness";
import { TmsClient } from "@/lib/tms/client";
import { idempotencyKey } from "@/lib/tms/idempotency";
import type { Slot, WriteAction } from "@/lib/tms/types";

const SLOTS: Slot[] = ["morning", "afternoon", "evening"];
const reattempt = (i: number): WriteAction => ({ kind: "reattempt", payload: { date: "2026-12-25", slot: SLOTS[i % 3], note: `rescued by chat #${i}` } });
const awbOf = (i: number) => `DLVT11${String(i).padStart(5, "0")}`;
const count = (sim: ReturnType<typeof createSim>, awb: string, event = "REATTEMPT_SCHEDULED") =>
  sim.mock.shipment(sim.tenant.apiKey, awb)!.timeline.filter((e) => e.event === event).length;

describe("TMS write-back under chaos (10% 500s, 20% lost responses, 30 req/min)", () => {
  it("200 shipments each get exactly one re-attempt, and the rate limit is never exceeded", async () => {
    const sim = createSim({ seedSize: 220, mock: { errorRate: 0.1, lostResponseRate: 0.2, rateLimitPerMin: 30, latencyMs: 120 } });
    const N = 200;
    const outs = await sim.run(Promise.all(Array.from({ length: N }, (_, i) => sim.client.write(awbOf(i), reattempt(i), { deadlineMs: 3 * 3600_000 }))));

    expect(outs.filter((o) => !o.ok)).toEqual([]);
    for (let i = 0; i < N; i++) {
      expect(count(sim, awbOf(i)), awbOf(i)).toBe(1);
      expect(sim.mock.shipment(sim.tenant.apiKey, awbOf(i))!.next_attempt).toEqual({ date: "2026-12-25", slot: SLOTS[i % 3] });
    }
    const stats = sim.mock.stats(sim.tenant.apiKey);
    // The chaos really happened...
    expect(stats.errors).toBeGreaterThan(5);
    expect(stats.lost).toBeGreaterThan(10);
    expect(outs.some((o) => o.ok && o.verifiedByRead)).toBe(true);
    // ...and we never tripped the TMS limiter: at most 25 requests in any 60 s span.
    expect(stats.rateLimited).toBe(0);
    expect(stats.maxInSlidingWindow).toBeLessThanOrEqual(25);

    // Repeating the same writes is free and changes nothing.
    const before = stats.requests;
    const again = await sim.run(Promise.all(Array.from({ length: 20 }, (_, i) => sim.client.write(awbOf(i), reattempt(i)))));
    expect(again.every((o) => o.ok && o.attempts === 0)).toBe(true);
    expect(sim.mock.stats(sim.tenant.apiKey).requests).toBe(before);
    for (let i = 0; i < 20; i++) expect(count(sim, awbOf(i))).toBe(1);

    // A different slot for an already rescheduled shipment is refused before reaching the TMS.
    const second = await sim.run(sim.client.write(awbOf(0), { kind: "reattempt", payload: { date: "2026-12-26", slot: "evening" } }));
    expect(second).toMatchObject({ ok: false, permanent: true, code: "ALREADY_RESCHEDULED" });
    expect(count(sim, awbOf(0))).toBe(1);
  });

  it("concurrent duplicate writes (5 at once, same AWB and payload) produce one event, across two client instances", async () => {
    const sim = createSim({ seedSize: 30, mock: { errorRate: 0.1, lostResponseRate: 0.2 } });
    // A second "instance" sharing the same ledger and limiter (as Postgres would provide).
    const other = new TmsClient({
      baseUrl: "http://mock-tms.test",
      apiKey: sim.tenant.apiKey,
      limiter: sim.limiter,
      ledger: sim.ledger,
      fetchImpl: sim.fetchImpl,
      now: sim.clock.now,
      sleep: sim.clock.sleep,
    });
    for (let i = 0; i < 10; i++) {
      const awb = awbOf(i);
      const outs = await sim.run(
        Promise.all([0, 1, 2, 3, 4].map((j) => (j % 2 ? other : sim.client).write(awb, reattempt(i), { deadlineMs: 600_000 }))),
      );
      expect(outs.every((o) => o.ok)).toBe(true);
      expect(new Set(outs.map((o) => o.idempotencyKey)).size).toBe(1);
      expect(count(sim, awb)).toBe(1);
    }
  });

  it("a write whose response was lost is confirmed by reading the shipment, even if the TMS forgot the key", async () => {
    const sim = createSim({ seedSize: 5, mock: { lostResponseRate: 1, lostResponseModes: ["drop", "hang", "error500"] } });
    const mockFetch = sim.fetchImpl;
    let posts = 0;
    // Wipe the TMS idempotency store after every POST: only our read-back can prevent a double.
    const forgetful = async (u: string | URL | Request, init?: RequestInit) => {
      try {
        return await mockFetch(u, init);
      } finally {
        if (init?.method === "POST") {
          posts++;
          sim.tenant.idem.clear();
        }
      }
    };
    const client = new TmsClient({
      baseUrl: "http://mock-tms.test",
      apiKey: sim.tenant.apiKey,
      limiter: sim.limiter,
      ledger: sim.ledger,
      fetchImpl: forgetful,
      now: sim.clock.now,
      sleep: sim.clock.sleep,
      requestTimeoutMs: 2000,
    });
    for (let i = 0; i < 3; i++) {
      posts = 0;
      const out = await sim.run(client.write(awbOf(i), reattempt(i)));
      expect(out).toMatchObject({ ok: true, verifiedByRead: true });
      expect(posts).toBe(1);
      expect(count(sim, awbOf(i))).toBe(1);
    }
  });

  it("an instance that died mid-write leaves a pending row; the next attempt reads first and does not resend", async () => {
    const sim = createSim({ seedSize: 5 });
    const awb = awbOf(1);
    const action = reattempt(1);
    const key = idempotencyKey(sim.client.tenantId, awb, action);
    // The dead instance had claimed the row and its POST reached the TMS.
    await sim.ledger.upsertPending({ idempotencyKey: key, tenantId: sim.client.tenantId, awb, kind: action.kind, payload: action.payload });
    sim.mock.setChaos({});
    await sim.run(
      sim.fetchImpl(`http://mock-tms.test/v1/shipments/${awb}/reattempt`, {
        method: "POST",
        headers: { authorization: `Bearer ${sim.tenant.apiKey}`, "idempotency-key": key },
        body: JSON.stringify(action.payload),
      }),
    );
    sim.tenant.idem.clear();
    const out = await sim.run(sim.client.write(awb, action));
    expect(out).toMatchObject({ ok: true, verifiedByRead: true, attempts: 0 });
    expect(count(sim, awb)).toBe(1);
  });

  it("reusing nothing across AWBs: every write gets its own key, so the tenant-global replay can never cross shipments", async () => {
    const sim = createSim({ seedSize: 5, mock: { lostResponseRate: 0.5 } });
    const outs = await sim.run(Promise.all([0, 1, 2].map((i) => sim.client.write(awbOf(i), { kind: "rto", payload: { reason: "refused" } }))));
    expect(new Set(outs.map((o) => o.idempotencyKey)).size).toBe(3);
    for (let i = 0; i < 3; i++) {
      expect(sim.mock.shipment(sim.tenant.apiKey, awbOf(i))!.status).toBe("RTO_CONFIRMED");
      expect(count(sim, awbOf(i), "RTO_CONFIRMED")).toBe(1);
    }
    // And after RTO our side refuses the re-attempt the TMS itself would accept.
    expect(await sim.run(sim.client.write(awbOf(0), reattempt(0)))).toMatchObject({ ok: false, code: "SHIPMENT_CLOSED" });
    expect(count(sim, awbOf(0))).toBe(0);
  });

  it("honours real 429s from the TMS when someone else spends the same key's budget", async () => {
    // Our limiter allows 25/min but the TMS only has 10 left for us (graders read with our key).
    const sim = createSim({ seedSize: 40, mock: { rateLimitPerMin: 10 } });
    const outs = await sim.run(Promise.all(Array.from({ length: 30 }, (_, i) => sim.client.write(awbOf(i), reattempt(i), { deadlineMs: 3600_000 }))));
    expect(outs.every((o) => o.ok)).toBe(true);
    for (let i = 0; i < 30; i++) expect(count(sim, awbOf(i))).toBe(1);
    const st = sim.mock.stats(sim.tenant.apiKey);
    expect(st.rateLimited).toBeGreaterThan(0);
    // One burst of 429s when the hidden budget runs out, then it waits for Retry-After instead
    // of hammering: far fewer 429s than requests.
    expect(st.rateLimited).toBeLessThanOrEqual(20);
    expect(st.rateLimited).toBeLessThan(st.passed);
  });
});
