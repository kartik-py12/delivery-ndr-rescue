import { describe, expect, it } from "vitest";
import { seededRandom, VirtualClock } from "@/mock-tms/clock";
import { createSim } from "@/mock-tms/harness";
import { idempotencyKey } from "@/lib/tms/idempotency";
import { MemoryLedger } from "@/lib/tms/ledger";
import { MemoryRateLimiter } from "@/lib/tms/rateLimiter";
import { resumeUnresolvedWrites } from "@/lib/tms/resume";
import { isApplied } from "@/lib/tms/verify";
import { pollOpenNdrs } from "@/lib/tms/poller";
import { TmsClient } from "@/lib/tms/client";
import { TmsError, type Shipment, type TmsCallEvent, type TmsEvent, type WriteAction } from "@/lib/tms/types";

const API_KEY = "sk_test_never_logged_123";

type Step = { status: number; body?: unknown; headers?: Record<string, string> } | "throw" | "hang";

/** fetch that plays a script and records what was sent. */
function scripted(steps: Step[]) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    const h = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, method: init?.method ?? "GET", headers: h, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const s = steps.shift();
    if (!s) throw new Error(`unexpected call ${init?.method} ${url}`);
    if (s === "throw") throw new TypeError("fetch failed");
    if (s === "hang") return new Promise<Response>(() => {});
    return new Response(s.body === undefined ? "" : JSON.stringify(s.body), { status: s.status, headers: { "content-type": "application/json", ...s.headers } });
  };
  return { impl, calls, remaining: () => steps.length };
}

function setup(steps: Step[], o: { limit?: number; requestTimeoutMs?: number } = {}) {
  const clock = new VirtualClock();
  const f = scripted(steps);
  const limiter = new MemoryRateLimiter({ limit: o.limit ?? 25, now: clock.now, sleep: clock.sleep });
  const ledger = new MemoryLedger(clock.now);
  const events: TmsEvent[] = [];
  const client = new TmsClient({
    baseUrl: "https://tms.test/",
    apiKey: API_KEY,
    limiter,
    ledger,
    fetchImpl: f.impl,
    now: clock.now,
    sleep: clock.sleep,
    random: seededRandom(5),
    requestTimeoutMs: o.requestTimeoutMs ?? 8000,
    onEvent: (e) => events.push(e),
  });
  return { clock, f, limiter, ledger, client, events, run: <T>(p: Promise<T>) => clock.run(p) };
}

const ship = (over: Partial<Shipment> = {}): Shipment => ({
  awb: "A1",
  status: "NDR",
  payment_mode: "COD",
  address: { line1: "1 Road", city: "Delhi", pincode: "110016" },
  next_attempt: null,
  opted_out: false,
  ...over,
});
const err = (status: number, code: string, headers?: Record<string, string>): Step => ({ status, body: { error: { code, message: code } }, headers });
const REATTEMPT: WriteAction = { kind: "reattempt", payload: { date: "2026-12-25", slot: "evening", note: "ring twice" } };

describe("idempotency keys", () => {
  it("are deterministic, ignore the free-text note, and differ by tenant, awb, action and payload", () => {
    const k = idempotencyKey("t1", "A1", REATTEMPT);
    expect(k).toMatch(/^ndr-[0-9a-f]{40}$/);
    expect(idempotencyKey("t1", "A1", REATTEMPT)).toBe(k);
    expect(idempotencyKey("t1", "A1", { kind: "reattempt", payload: { date: "2026-12-25", slot: "evening" } })).toBe(k);
    expect(idempotencyKey("t1", "A1", { kind: "reattempt", payload: { slot: "evening", date: "2026-12-25", note: "other" } })).toBe(k);
    expect(idempotencyKey("t1", "A2", REATTEMPT)).not.toBe(k);
    expect(idempotencyKey("t2", "A1", REATTEMPT)).not.toBe(k);
    expect(idempotencyKey("t1", "A1", { kind: "reattempt", payload: { date: "2026-12-25", slot: "morning" } })).not.toBe(k);
    const addr = (landmark?: string | null): WriteAction => ({ kind: "address", payload: { line1: "1 Road", city: "Delhi", pincode: "110016", landmark } });
    expect(idempotencyKey("t1", "A1", addr())).toBe(idempotencyKey("t1", "A1", addr(null)));
    expect(idempotencyKey("t1", "A1", addr())).toBe(idempotencyKey("t1", "A1", addr("")));
    expect(idempotencyKey("t1", "A1", addr("Gate 2"))).not.toBe(idempotencyKey("t1", "A1", addr()));
    expect(idempotencyKey("t1", "A1", { kind: "rto", payload: { reason: "a" } })).toBe(idempotencyKey("t1", "A1", { kind: "rto", payload: { reason: "b" } }));
  });
});

describe("TmsClient reads", () => {
  it("retries 500s with backoff and then succeeds", async () => {
    const { f, client, events, run } = setup([err(500, "INTERNAL"), err(500, "INTERNAL"), { status: 200, body: ship() }]);
    const s = await run(client.getShipment("A1"));
    expect(s.awb).toBe("A1");
    expect(f.calls).toHaveLength(3);
    expect(f.calls[0].url).toBe("https://tms.test/v1/shipments/A1");
    expect(events.map((e) => (e as TmsCallEvent).status)).toEqual([500, 500, 200]);
    expect(events.map((e) => (e as TmsCallEvent).attempt)).toEqual([1, 2, 3]);
  });

  it("honours Retry-After on 429 and shares the block through the limiter", async () => {
    const { clock, f, client, run } = setup([err(429, "RATE_LIMITED", { "retry-after": "7" }), { status: 200, body: ship() }]);
    const t0 = clock.now();
    await run(client.getShipment("A1"));
    expect(f.calls).toHaveLength(2);
    expect(clock.now() - t0).toBeGreaterThanOrEqual(7000);
  });

  it("gives up with RATE_LIMITED when Retry-After does not fit the deadline", async () => {
    const { client, run } = setup([err(429, "RATE_LIMITED", { "retry-after": "60" })]);
    await expect(run(client.getShipment("A1", { deadlineMs: 10_000 }))).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });

  it("does not retry 4xx and surfaces the TMS error code", async () => {
    const { f, client, run } = setup([err(404, "NOT_FOUND")]);
    const e = await run(client.getShipment("NOPE")).catch((x) => x);
    expect(e).toBeInstanceOf(TmsError);
    expect(e).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(f.calls).toHaveLength(1);
  });

  it("retries timeouts and network errors", async () => {
    const { f, client, events, run } = setup(["hang", "throw", { status: 200, body: ship() }], { requestTimeoutMs: 1000 });
    await run(client.getShipment("A1"));
    expect(f.calls).toHaveLength(3);
    expect(events.map((e) => (e as TmsCallEvent).status)).toEqual(["timeout", "network_error", 200]);
  });

  it("throws TMS_UNAVAILABLE when the read deadline runs out", async () => {
    const { client, run } = setup(Array.from({ length: 8 }, () => err(500, "INTERNAL")));
    await expect(run(client.getShipment("A1", { deadlineMs: 2000 }))).rejects.toMatchObject({ code: "TMS_UNAVAILABLE" });
  });

  it("follows next_page over uneven pages without assuming a page size", async () => {
    const ev = (n: number) => ({ ndr_id: `N${n}`, awb: `A${n}` });
    const { f, client, run } = setup([
      { status: 200, body: { data: [1, 2, 3, 4, 5].map(ev), page: 1, per_page: 50, total: 10, next_page: 2 } },
      { status: 200, body: { data: [6, 7].map(ev), page: 2, per_page: 50, total: 10, next_page: 3 } },
      { status: 200, body: { data: [8, 9, 10].map(ev), page: 3, per_page: 50, total: 10, next_page: null } },
    ]);
    const got: string[] = [];
    await run(
      (async () => {
        for await (const e of client.iterateNdr({ status: "open" })) got.push(e.ndr_id);
      })(),
    );
    expect(got).toEqual(["N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9", "N10"]);
    expect(f.calls.map((c) => new URL(c.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
    expect(f.calls.every((c) => new URL(c.url).searchParams.get("status") === "open")).toBe(true);
  });

  it("stops if next_page points back to a page already read", async () => {
    const { client, run } = setup([
      { status: 200, body: { data: [{ ndr_id: "N1" }], page: 1, per_page: 1, total: 2, next_page: 2 } },
      { status: 200, body: { data: [{ ndr_id: "N2" }], page: 2, per_page: 1, total: 2, next_page: 1 } },
    ]);
    const got: string[] = [];
    await run((async () => { for await (const e of client.iterateNdr()) got.push(e.ndr_id); })());
    expect(got).toEqual(["N1", "N2"]);
  });

  it("never puts the API key or a pincode into events", async () => {
    const { client, events, run, f } = setup([{ status: 200, body: { pincode: "110016", valid: true, serviceable: true } }]);
    await run(client.checkPincode("110016"));
    expect(f.calls[0].headers.authorization).toBe(`Bearer ${API_KEY}`);
    const dump = JSON.stringify(events);
    expect(dump).not.toContain(API_KEY);
    expect(dump).not.toContain("110016");
    expect((events[0] as TmsCallEvent).path).toBe("/v1/pincodes/:pincode");
  });

  it("reuses one Idempotency-Key across retries of a sandbox NDR create", async () => {
    const { client, f, run } = setup([err(500, "INTERNAL"), { status: 201, body: { ndr_id: "X", awb: "DLVSB1234567" } }]);
    await run(client.createSandboxNdr({ reason_code: "ADDRESS_ISSUE", language: "en", customer_name: "A" }));
    expect(f.calls[0].headers["idempotency-key"]).toBeTruthy();
    expect(f.calls[1].headers["idempotency-key"]).toBe(f.calls[0].headers["idempotency-key"]);
  });
});

describe("rate limiter", () => {
  it("spaces requests to the limit over a sliding 60 s window", async () => {
    const steps: Step[] = Array.from({ length: 6 }, () => ({ status: 200, body: ship() }));
    const { clock, client, run } = setup(steps, { limit: 5 });
    const t0 = clock.now();
    await run(Promise.all(Array.from({ length: 6 }, () => client.getShipment("A1", { deadlineMs: 120_000 }))));
    expect(clock.now() - t0).toBe(60_000);
  });

  it("throws RATE_BUDGET_EXHAUSTED when no slot frees up before the deadline", async () => {
    const clock = new VirtualClock();
    const l = new MemoryRateLimiter({ limit: 2, now: clock.now, sleep: clock.sleep });
    await clock.run(l.acquire("t", clock.now() + 1000));
    await clock.run(l.acquire("t", clock.now() + 1000));
    await expect(clock.run(l.acquire("t", clock.now() + 1000))).rejects.toMatchObject({ status: 429, code: "RATE_BUDGET_EXHAUSTED" });
    await l.block("t2", clock.now() + 5000);
    const t0 = clock.now();
    await clock.run(l.acquire("t2", clock.now() + 10_000));
    expect(clock.now() - t0).toBe(5000);
  });
});

describe("TmsClient.write", () => {
  it("sends the derived Idempotency-Key and records success in the ledger", async () => {
    const { client, f, ledger, run } = setup([{ status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }) }]);
    const out = await run(client.write("A1", REATTEMPT));
    expect(out).toMatchObject({ ok: true, replayed: false, verifiedByRead: false, attempts: 1 });
    expect(f.calls[0]).toMatchObject({ method: "POST", url: "https://tms.test/v1/shipments/A1/reattempt", body: REATTEMPT.payload });
    expect(f.calls[0].headers["idempotency-key"]).toBe(out.idempotencyKey);
    expect((await ledger.get(out.idempotencyKey))?.status).toBe("succeeded");
    // Repeat: served from the ledger, no network.
    const again = await run(client.write("A1", REATTEMPT));
    expect(again).toMatchObject({ ok: true, replayed: true, attempts: 0 });
    expect(f.calls).toHaveLength(1);
  });

  it("after an ambiguous 500, reads the shipment and does not resend a write that landed", async () => {
    const { client, f, events, run } = setup([err(500, "INTERNAL"), { status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }) }]);
    const out = await run(client.write("A1", REATTEMPT));
    expect(out).toMatchObject({ ok: true, verifiedByRead: true });
    expect(f.calls.map((c) => c.method)).toEqual(["POST", "GET"]);
    expect(events.some((e) => e.type === "tms_call" && e.verifiedByRead)).toBe(true);
  });

  it("after a dropped connection that did not land, retries with the SAME key", async () => {
    const { client, f, run } = setup(["throw", { status: 200, body: ship() }, { status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }), headers: { "idempotent-replay": "false" } }]);
    const out = await run(client.write("A1", REATTEMPT));
    expect(out).toMatchObject({ ok: true, attempts: 2, verifiedByRead: false });
    const posts = f.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].headers["idempotency-key"]).toBe(posts[0].headers["idempotency-key"]);
  });

  it("reports replayed when the TMS answers from its idempotency store", async () => {
    const { client, run } = setup([{ status: 200, body: ship(), headers: { "idempotent-replay": "true" } }]);
    expect(await run(client.write("A1", { kind: "rto", payload: { reason: "refused" } }))).toMatchObject({ ok: true, replayed: true });
  });

  it("treats 4xx as permanent without retrying", async () => {
    const { client, f, ledger, run } = setup([err(422, "SUNDAY")]);
    const out = await run(client.write("A1", { kind: "reattempt", payload: { date: "2026-12-27", slot: "evening" } }));
    expect(out).toMatchObject({ ok: false, permanent: true, status: 422, code: "SUNDAY", attempts: 1 });
    expect(f.calls).toHaveLength(1);
    expect((await ledger.get(out.idempotencyKey))?.status).toBe("failed");
  });

  it("refuses a second, different reattempt (never double-book) and writes after RTO", async () => {
    const { client, f, run } = setup([
      { status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }) },
      { status: 200, body: ship({ status: "RTO_CONFIRMED" }) },
    ]);
    await run(client.write("A1", REATTEMPT));
    const second = await run(client.write("A1", { kind: "reattempt", payload: { date: "2026-12-26", slot: "morning" } }));
    expect(second).toMatchObject({ ok: false, permanent: true, status: 409, code: "ALREADY_RESCHEDULED", attempts: 0 });
    await run(client.write("A2", { kind: "rto", payload: { reason: "refused" } }));
    const after = await run(client.write("A2", REATTEMPT));
    expect(after).toMatchObject({ ok: false, code: "SHIPMENT_CLOSED" });
    expect(f.calls).toHaveLength(2);
  });

  it("allows a corrected reattempt after the first was refused by the TMS", async () => {
    const { client, run } = setup([err(422, "SUNDAY"), { status: 200, body: ship() }]);
    await run(client.write("A1", { kind: "reattempt", payload: { date: "2026-12-27", slot: "evening" } }));
    expect(await run(client.write("A1", REATTEMPT))).toMatchObject({ ok: true });
  });

  it("treats 409 OPTED_OUT on an opt-out as success (the goal state holds)", async () => {
    const { client, run } = setup([err(409, "OPTED_OUT")]);
    expect(await run(client.write("A1", { kind: "opt_out", payload: {} }))).toMatchObject({ ok: true });
  });

  it("returns TMS_UNAVAILABLE at the deadline, leaves the row unknown, and the resume tick finishes it without a double write", async () => {
    const steps: Step[] = [err(500, "INTERNAL"), err(500, "INTERNAL"), err(500, "INTERNAL"), err(500, "INTERNAL")];
    const { clock, client, f, ledger, run } = setup(steps);
    const out = await run(client.write("A1", REATTEMPT, { deadlineMs: 1500 }));
    expect(out).toMatchObject({ ok: false, permanent: false, code: "TMS_UNAVAILABLE" });
    expect((await ledger.get(out.idempotencyKey))?.status).toBe("unknown");
    expect(f.remaining()).toBe(0);

    // Later the TMS is back; the earlier attempt had in fact landed.
    clock.set(clock.now() + 5 * 60_000);
    const g = scripted([{ status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }) }]);
    const resumed = new TmsClient({ baseUrl: "https://tms.test", apiKey: API_KEY, limiter: new MemoryRateLimiter({ now: clock.now, sleep: clock.sleep }), ledger, fetchImpl: g.impl, now: clock.now, sleep: clock.sleep });
    const r = await clock.run(resumeUnresolvedWrites(ledger, () => resumed, { now: clock.now }));
    expect(r).toMatchObject({ scanned: 1, succeeded: 1 });
    expect(g.calls.map((c) => c.method)).toEqual(["GET"]); // verified by read, not re-sent
    expect((await ledger.get(out.idempotencyKey))?.status).toBe("succeeded");
  });

  it("serializes concurrent writes for one AWB so only one POST goes out", async () => {
    const { client, f, run } = setup([{ status: 200, body: ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }) }]);
    const outs = await run(Promise.all(Array.from({ length: 5 }, () => client.write("A1", REATTEMPT))));
    expect(outs.every((o) => o.ok)).toBe(true);
    expect(f.calls).toHaveLength(1);
  });
});

describe("isApplied", () => {
  it("recognises each action in the shipment state and tolerates missing fields", () => {
    expect(isApplied(REATTEMPT, ship({ next_attempt: { date: "2026-12-25", slot: "evening" } }))).toBe(true);
    expect(isApplied(REATTEMPT, ship({ next_attempt: { date: "2026-12-25", slot: "morning" } }))).toBe(false);
    expect(isApplied({ kind: "address", payload: { line1: "1 Road", city: "Delhi", pincode: "110016" } }, ship())).toBe(true);
    expect(isApplied({ kind: "payment_mode", payload: { mode: "prepaid" } }, ship({ payment_mode: "PREPAID_PENDING" }))).toBe(true);
    expect(isApplied({ kind: "rto", payload: { reason: "x" } }, ship({ status: "RTO_CONFIRMED" }))).toBe(true);
    expect(isApplied({ kind: "opt_out", payload: {} }, ship({ opted_out: true }))).toBe(true);
    expect(isApplied(REATTEMPT, {} as Shipment)).toBe(false);
    expect(isApplied(REATTEMPT, null)).toBe(false);
  });
});

describe("pollOpenNdrs", () => {
  it("walks the open feed through the limiter, survives a failing page, dedupes, and stops at maxPages", async () => {
    const sim = createSim({ seedSize: 130, mock: { errorRate: 0.3 } });
    const seen: string[] = [];
    const r = await sim.run(pollOpenNdrs(sim.client, { onNdr: (e) => void seen.push(e.ndr_id), perPage: 50, now: sim.clock.now, deadlineMs: 600_000 }));
    expect(r.stoppedReason).toBe("done");
    expect(r.pages).toBe(3);
    expect(new Set(seen).size).toBe(130);
    const capped = await sim.run(pollOpenNdrs(sim.client, { onNdr: () => {}, perPage: 50, maxPages: 1, now: sim.clock.now }));
    expect(capped).toMatchObject({ pages: 1, events: 50, stoppedReason: "max_pages" });
  });

  it("stops cleanly at the deadline", async () => {
    const sim = createSim({ seedSize: 130, mock: { errorRate: 1 } });
    const r = await sim.run(pollOpenNdrs(sim.client, { onNdr: () => {}, now: sim.clock.now, deadlineMs: 5000 }));
    expect(["deadline", "error"]).toContain(r.stoppedReason);
    expect(r.events).toBe(0);
    expect(r.pageErrors).toBeGreaterThan(0);
  });
});
