import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockFetch, createMockTms, loadSeedFile, type MockTms } from "@/mock-tms/server";

// Thursday 2026-12-24 12:00 IST. The reattempt window is 2026-12-24..2026-12-27; the 27th is a Sunday.
const NOW = Date.UTC(2026, 11, 24, 6, 30, 0);
const KEY = "sk_test_fidelity";

function setup(extra: Parameters<typeof createMockTms>[0] = {}) {
  const mock = createMockTms({ seed: loadSeedFile().slice(0, 120), rngSeed: 1, ...extra });
  mock.setNow(NOW);
  const t = mock.createTenant({ apiKey: KEY, prefix: "AB12" });
  return { mock, t };
}

async function call(mock: MockTms, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await mock.handle(
    new Request(`http://mock.test${path}`, {
      method,
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: res.status, headers: res.headers, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const AWB0 = "DLVAB12100000";
const AWB1 = "DLVAB12100001";

describe("mock TMS fidelity", () => {
  it("creates tenants that are seeded with prefixed AWBs and recent timestamps", async () => {
    const mock = createMockTms({ seed: loadSeedFile().slice(0, 10), rngSeed: 3 });
    mock.setNow(NOW);
    const res = await mock.handle(new Request("http://mock.test/v1/sandbox/tenants", { method: "POST", body: JSON.stringify({ name: "x" }) }));
    expect(res.status).toBe(201);
    const t = (await res.json()) as { tenant_id: string; api_key: string; ndr_events: number };
    expect(t.ndr_events).toBe(10);
    const page = await mock.handle(new Request("http://mock.test/v1/ndr", { headers: { authorization: `Bearer ${t.api_key}` } }));
    const data = ((await page.json()) as { data: { awb: string; ndr_id: string; attempted_at: string }[] }).data;
    expect(data[0].awb).toMatch(/^DLV[0-9A-F]{4}100000$/);
    expect(data[0].ndr_id).toMatch(/^NDR[0-9A-F]{4}00001$/);
    const newest = Math.max(...data.map((d) => Date.parse(d.attempted_at)));
    expect(NOW - newest).toBe(30 * 60_000);
  });

  it("requires a valid bearer key", async () => {
    const { mock } = setup();
    const r1 = await mock.handle(new Request("http://mock.test/v1/ndr"));
    expect(r1.status).toBe(401);
    expect(await r1.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Missing or invalid API key" } });
    const r2 = await mock.handle(new Request("http://mock.test/v1/ndr", { headers: { authorization: "Bearer nope" } }));
    expect(r2.status).toBe(401);
  });

  it("paginates the NDR feed with a 50 cap and filters by status and awb", async () => {
    const { mock } = setup();
    const p1 = await call(mock, "GET", "/v1/ndr?status=open&per_page=100");
    expect(p1.body.per_page).toBe(50);
    expect(p1.body.data).toHaveLength(50);
    expect(p1.body.total).toBe(120);
    expect(p1.body.next_page).toBe(2);
    const p3 = await call(mock, "GET", "/v1/ndr?status=open&per_page=50&page=3");
    expect(p3.body.data).toHaveLength(20);
    expect(p3.body.next_page).toBeNull();
    await call(mock, "POST", `/v1/shipments/${AWB1}/rto`, { reason: "refused" });
    expect((await call(mock, "GET", "/v1/ndr?status=open&per_page=50")).body.total).toBe(119);
    const closed = await call(mock, "GET", `/v1/ndr?status=closed`);
    expect(closed.body.data.map((d: { awb: string }) => d.awb)).toEqual([AWB1]);
    // No status filter: both open and closed, like the live sandbox.
    const byAwb = await call(mock, "GET", `/v1/ndr?awb=${AWB1}`);
    expect(byAwb.body.data[0].status).toBe("closed");
  });

  it("returns shipments and 404s unknown AWBs", async () => {
    const { mock } = setup();
    const s = await call(mock, "GET", `/v1/shipments/${AWB0}`);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ awb: AWB0, status: "NDR", next_attempt: null, opted_out: false });
    expect(s.body.timeline[0].event).toBe("DELIVERY_FAILED");
    expect("payment_link" in s.body).toBe(false);
    const nf = await call(mock, "GET", "/v1/shipments/DLVNOPE");
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe("NOT_FOUND");
  });

  it("checks pincodes", async () => {
    const { mock } = setup();
    expect((await call(mock, "GET", "/v1/pincodes/11001")).body).toEqual({ pincode: "11001", valid: false, serviceable: false });
    expect((await call(mock, "GET", "/v1/pincodes/999999")).body).toEqual({ pincode: "999999", valid: true, serviceable: false });
    expect((await call(mock, "GET", "/v1/pincodes/110016")).body).toEqual({ pincode: "110016", valid: true, serviceable: true });
  });

  it("enforces the reattempt rules: IST window incl. today, no Sunday, valid slot", async () => {
    const { mock } = setup();
    const sunday = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-27", slot: "evening" });
    expect(sunday).toMatchObject({ status: 422, body: { error: { code: "SUNDAY", message: "No deliveries on Sunday" } } });
    const late = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-28", slot: "evening" });
    expect(late.body.error).toEqual({ code: "BAD_DATE", message: "date must be between 2026-12-24 and 2026-12-27" });
    const past = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-23", slot: "evening" });
    expect(past.body.error.code).toBe("BAD_DATE");
    const slot = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "night" });
    expect(slot.body.error).toEqual({ code: "BAD_SLOT", message: "slot must be morning, afternoon or evening" });
    const today = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-24", slot: "evening", note: "call first" });
    expect(today.status).toBe(200);
    expect(today.body).toEqual({
      awb: AWB0,
      status: "REATTEMPT_SCHEDULED",
      next_attempt: { date: "2026-12-24", slot: "evening" },
      address: expect.any(Object),
      payment_mode: "COD",
      payment_link: null,
      opted_out: false,
    });
    const s = await call(mock, "GET", `/v1/shipments/${AWB0}`);
    expect(s.body.timeline.at(-1)).toMatchObject({ event: "REATTEMPT_SCHEDULED", detail: "2026-12-24 evening: call first" });
  });

  it("rolls the date window over at IST midnight, not UTC", async () => {
    const { mock } = setup();
    mock.setNow(Date.UTC(2026, 11, 24, 18, 31)); // 00:01 IST on the 25th
    const r = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-24", slot: "morning" });
    expect(r.body.error).toEqual({ code: "BAD_DATE", message: "date must be between 2026-12-25 and 2026-12-28" });
  });

  it("adds a second REATTEMPT_SCHEDULED for a second reattempt with a new key (the double reschedule)", async () => {
    const { mock } = setup();
    await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "morning" }, { "idempotency-key": "k1" });
    await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "morning" }, { "idempotency-key": "k2" });
    const s = mock.shipment(KEY, AWB0)!;
    expect(s.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(2);
  });

  it("replays idempotent writes globally per tenant, ignoring path and AWB", async () => {
    const { mock } = setup();
    const first = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "morning" }, { "idempotency-key": "same" });
    expect(first.headers.get("idempotent-replay")).toBeNull();
    const again = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "morning" }, { "idempotency-key": "same" });
    expect(again.headers.get("idempotent-replay")).toBe("true");
    expect(again.body).toEqual(first.body);
    // Same key, different AWB and action: replays AWB0's answer, AWB1 is untouched.
    const other = await call(mock, "POST", `/v1/shipments/${AWB1}/rto`, { reason: "x" }, { "idempotency-key": "same" });
    expect(other.headers.get("idempotent-replay")).toBe("true");
    expect(other.body.awb).toBe(AWB0);
    expect(mock.shipment(KEY, AWB1)!.status).toBe("NDR");
    expect(mock.shipment(KEY, AWB0)!.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("validates and applies address updates", async () => {
    const { mock } = setup();
    const bad = await call(mock, "POST", `/v1/shipments/${AWB0}/address`, { line1: "x", city: "Delhi", pincode: "11001" });
    expect(bad.body.error).toEqual({ code: "BAD_PINCODE", message: "pincode must be 6 digits" });
    const ns = await call(mock, "POST", `/v1/shipments/${AWB0}/address`, { line1: "x", city: "Delhi", pincode: "999999" });
    expect(ns.body.error).toEqual({ code: "NOT_SERVICEABLE", message: "We do not deliver to this pincode" });
    const ok = await call(mock, "POST", `/v1/shipments/${AWB0}/address`, { line1: "12, Hauz Khas", city: "New Delhi", pincode: "110016" });
    expect(ok.status).toBe(200);
    expect(ok.body.address).toEqual({ line1: "12, Hauz Khas", landmark: null, city: "New Delhi", pincode: "110016" });
    expect(ok.body.status).toBe("NDR");
    expect(mock.shipment(KEY, AWB0)!.timeline.at(-1)).toMatchObject({ event: "ADDRESS_UPDATED", detail: "12, Hauz Khas, 110016" });
  });

  it("switches to prepaid only, with a payment link", async () => {
    const { mock } = setup();
    const bad = await call(mock, "POST", `/v1/shipments/${AWB0}/payment-mode`, { mode: "cod" });
    expect(bad.body.error).toEqual({ code: "BAD_MODE", message: "Only prepaid is supported" });
    const ok = await call(mock, "POST", `/v1/shipments/${AWB0}/payment-mode`, { mode: "prepaid" });
    expect(ok.body.payment_mode).toBe("PREPAID_PENDING");
    expect(ok.body.payment_link).toMatch(/^https:\/\//);
    const s = await call(mock, "GET", `/v1/shipments/${AWB0}`);
    expect(s.body.payment_link).toBe(ok.body.payment_link);
    expect(s.body.timeline.at(-1)).toMatchObject({ event: "PAYMENT_LINK_SENT", detail: ok.body.payment_link });
  });

  it("confirms RTO and, like the real TMS, still accepts a reattempt afterwards", async () => {
    const { mock } = setup();
    const r = await call(mock, "POST", `/v1/shipments/${AWB0}/rto`, { reason: "customer refused" });
    expect(r.body.status).toBe("RTO_CONFIRMED");
    expect(mock.shipment(KEY, AWB0)!.timeline.at(-1)).toMatchObject({ event: "RTO_CONFIRMED", detail: "customer refused" });
    const after = await call(mock, "POST", `/v1/shipments/${AWB0}/reattempt`, { date: "2026-12-25", slot: "morning" });
    expect(after.status).toBe(200);
  });

  it("opt-out blocks every later write with 409 OPTED_OUT", async () => {
    const { mock } = setup();
    const r = await call(mock, "POST", `/v1/shipments/${AWB0}/opt-out`, {});
    expect(r.body.opted_out).toBe(true);
    expect(mock.shipment(KEY, AWB0)!.timeline.at(-1)!.event).toBe("CUSTOMER_OPTED_OUT");
    for (const [p, b] of [
      ["reattempt", { date: "2026-12-25", slot: "morning" }],
      ["opt-out", {}],
      ["rto", { reason: "x" }],
    ] as const) {
      const w = await call(mock, "POST", `/v1/shipments/${AWB0}/${p}`, b);
      expect(w.status).toBe(409);
      expect(w.body.error.code).toBe("OPTED_OUT");
    }
  });

  it("rate limits at 30/min in a fixed window with Retry-After", async () => {
    const { mock } = setup();
    for (let i = 0; i < 30; i++) expect((await call(mock, "GET", `/v1/pincodes/110016`)).status).toBe(200);
    mock.setNow(NOW + 20_000);
    const limited = await call(mock, "GET", `/v1/pincodes/110016`);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
    expect(limited.headers.get("retry-after")).toBe("40");
    mock.setNow(NOW + 60_000);
    expect((await call(mock, "GET", `/v1/pincodes/110016`)).status).toBe(200);
  });

  it("chaos: a 500 before anything happens does not apply the write", async () => {
    const { mock } = setup({ errorRate: 1 });
    const r = await call(mock, "POST", `/v1/shipments/${AWB0}/rto`, { reason: "x" });
    expect(r.status).toBe(500);
    expect(mock.shipment(KEY, AWB0)!.status).toBe("NDR");
  });

  it("chaos: a lost response applies the write but the client sees a dropped connection", async () => {
    const { mock } = setup({ lostResponseRate: 1, lostResponseModes: ["drop"] });
    const f = createMockFetch(mock);
    await expect(
      f(`http://mock.test/v1/shipments/${AWB0}/rto`, {
        method: "POST",
        headers: { authorization: `Bearer ${KEY}`, "idempotency-key": "lost-1" },
        body: JSON.stringify({ reason: "x" }),
      }),
    ).rejects.toThrow("fetch failed");
    expect(mock.shipment(KEY, AWB0)!.status).toBe("RTO_CONFIRMED");
    expect(mock.tenant(KEY)!.idem.has("lost-1")).toBe(true);
  });

  it("chaos: a hanging lost response rejects when the caller aborts", async () => {
    const { mock } = setup({ lostResponseRate: 1, lostResponseModes: ["hang"] });
    const f = createMockFetch(mock);
    const ctrl = new AbortController();
    const p = f(`http://mock.test/v1/shipments/${AWB0}/opt-out`, { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: "{}", signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toThrow(/abort/i);
    expect(mock.shipment(KEY, AWB0)!.opted_out).toBe(true);
  });

  it("creates sandbox NDRs and delivers ndr.created to registered webhooks", async () => {
    const hooks: unknown[] = [];
    const { mock } = setup({ onWebhook: (_u, p) => hooks.push(p) });
    expect((await call(mock, "POST", "/v1/webhooks", { url: "https://example.test/hook" })).body).toEqual({ url: "https://example.test/hook" });
    const r = await call(mock, "POST", "/v1/sandbox/ndr", { reason_code: "ADDRESS_ISSUE", language: "ta", customer_name: "Asha" });
    expect(r.status).toBe(201);
    expect(r.body.awb).toMatch(/^DLVSB[0-9A-F]{7}$/);
    expect(r.body.customer.preferred_language).toBe("ta");
    expect(hooks).toHaveLength(1);
    expect((await call(mock, "GET", `/v1/shipments/${r.body.awb}`)).status).toBe(200);
  });
});

describe("mock TMS route", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is 404 unless ENABLE_MOCK_TMS=true, then serves /api/mock-tms/v1/...", async () => {
    const { GET, POST } = await import("@/app/api/mock-tms/[...path]/route");
    vi.stubEnv("ENABLE_MOCK_TMS", "false");
    const off = await GET(new Request("http://x/api/mock-tms/v1/ndr"), { params: Promise.resolve({ path: ["v1", "ndr"] }) });
    expect(off.status).toBe(404);

    vi.stubEnv("ENABLE_MOCK_TMS", "true");
    const created = await POST(new Request("http://x/api/mock-tms/v1/sandbox/tenants", { method: "POST", body: JSON.stringify({ name: "demo" }) }), {
      params: Promise.resolve({ path: ["v1", "sandbox", "tenants"] }),
    });
    expect(created.status).toBe(201);
    const { api_key, ndr_events } = (await created.json()) as { api_key: string; ndr_events: number };
    expect(ndr_events).toBe(2000);
    const page = await GET(new Request("http://x/api/mock-tms/v1/ndr?per_page=5", { headers: { authorization: `Bearer ${api_key}` } }), {
      params: Promise.resolve({ path: ["v1", "ndr"] }),
    });
    expect(page.status).toBe(200);
    expect(((await page.json()) as { data: unknown[] }).data).toHaveLength(5);
  });
});
