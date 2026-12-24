import { readFileSync } from "node:fs";
import path from "node:path";
import type { NdrEvent, Shipment, Slot, TimelineEntry } from "../lib/tms/types";
import { seededRandom } from "./clock";

/**
 * In-memory replica of the Dellivery TMS sandbox, built from what the real sandbox did when
 * probed on 2026-12-24 (status codes, error codes and messages, timeline event names, the
 * tenant-global Idempotency-Key replay, the IST date window, 30 req/min fixed window).
 * Chaos knobs reproduce the failure modes the graders use: random 500s, lost responses to
 * writes that succeeded, latency and rate limiting, all on an injectable clock + seeded RNG.
 */

/** How a lost response looks to the client: a 500, a dropped connection, or no answer at all. */
export type LostMode = "error500" | "drop" | "hang";

export interface MockTmsOptions {
  /** NDR events each new tenant is seeded with. Default: data/ndr_events.jsonl (2,000 events). */
  seed?: NdrEvent[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  rngSeed?: number;
  /** Probability of a 500 before the request does anything. */
  errorRate?: number;
  /** Probability that a successful write is applied but its response is lost. */
  lostResponseRate?: number;
  lostResponseModes?: LostMode[];
  latencyMs?: number;
  rateLimitPerMin?: number;
  rateWindowMs?: number;
  nonServiceablePincodes?: string[];
  onWebhook?: (url: string, payload: unknown) => void;
}

export interface MockNdr extends NdrEvent {
  status: "open" | "closed";
}

export interface MockShipment extends Shipment {
  brand: string;
  cod_amount: number;
  timeline: TimelineEntry[];
}

export interface LogEntry {
  at: number;
  method: string;
  path: string;
  status: number;
  outcome: "ok" | "rate_limited" | "error" | "lost" | "rejected";
  idempotencyKey?: string;
  replayed?: boolean;
}

export interface MockTenant {
  id: string;
  name: string;
  apiKey: string;
  prefix: string;
  ndrs: MockNdr[];
  shipments: Map<string, MockShipment>;
  idem: Map<string, { status: number; body: unknown }>;
  window: { start: number; count: number };
  webhooks: string[];
  log: LogEntry[];
}

type Dispatch = { response: Response; lost?: LostMode };

const SLOTS: Slot[] = ["morning", "afternoon", "evening"];
const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"];
const IST_OFFSET_MS = 5.5 * 3600_000;

let fileSeed: NdrEvent[] | null = null;
export function loadSeedFile(file = path.join(process.cwd(), "data", "ndr_events.jsonl")): NdrEvent[] {
  if (!fileSeed) {
    fileSeed = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as NdrEvent);
  }
  return fileSeed;
}

function err(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return json(status, { error: { code, message } }, headers);
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function istDate(nowMs: number, plusDays = 0): string {
  const d = new Date(nowMs + IST_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + plusDays)).toISOString().slice(0, 10);
}

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function createMockTms(opts: MockTmsOptions = {}) {
  let fixedNow: number | null = null;
  const now = () => fixedNow ?? (opts.now ?? Date.now)();
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const rnd = opts.random ?? seededRandom(opts.rngSeed ?? 42);
  const chaos = {
    errorRate: opts.errorRate ?? 0,
    lostResponseRate: opts.lostResponseRate ?? 0,
    lostResponseModes: opts.lostResponseModes ?? (["error500", "drop", "hang"] as LostMode[]),
    latencyMs: opts.latencyMs ?? 0,
    rateLimitPerMin: opts.rateLimitPerMin ?? 30,
  };
  const windowMs = opts.rateWindowMs ?? 60_000;
  const nonServiceable = new Set(opts.nonServiceablePincodes ?? ["999999"]);
  const tenants = new Map<string, MockTenant>(); // by api key
  const usedPrefixes = new Set<string>();

  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16))
      .join("")
      .toUpperCase();

  function shipmentFrom(e: NdrEvent): MockShipment {
    return {
      awb: e.awb,
      brand: e.brand,
      status: "NDR",
      payment_mode: e.payment_mode,
      cod_amount: e.cod_amount,
      address: { ...e.address },
      next_attempt: null,
      opted_out: false,
      payment_link: null,
      timeline: [{ at: e.attempted_at, event: "DELIVERY_FAILED", detail: String(e.reason_code) }],
    };
  }

  function createTenant(o: { name?: string; apiKey?: string; prefix?: string; seed?: NdrEvent[] } = {}): MockTenant {
    let prefix = o.prefix;
    while (!prefix || (usedPrefixes.has(prefix) && !o.prefix)) prefix = hex(4);
    usedPrefixes.add(prefix);
    const seed = o.seed ?? opts.seed ?? loadSeedFile();
    // Shift timestamps so the newest NDR happened 30 minutes ago, keeping relative gaps.
    const newest = Math.max(...seed.map((e) => Date.parse(e.attempted_at)).filter(Number.isFinite), 0);
    const shift = newest ? now() - 30 * 60_000 - newest : 0;
    const ndrs: MockNdr[] = seed.map((e) => {
      const c = structuredClone(e) as MockNdr;
      c.ndr_id = c.ndr_id.replace("SAMPLE", prefix!);
      c.awb = c.awb.replace("SAMPLE", prefix!);
      const t = Date.parse(c.attempted_at);
      if (Number.isFinite(t)) c.attempted_at = new Date(t + shift).toISOString();
      c.status = "open";
      return c;
    });
    const t: MockTenant = {
      id: `tnt_${hex(12).toLowerCase()}`,
      name: o.name ?? "tenant",
      apiKey: o.apiKey ?? `sk_sandbox_${hex(32).toLowerCase()}`,
      prefix,
      ndrs,
      shipments: new Map(ndrs.map((e) => [e.awb, shipmentFrom(e)])),
      idem: new Map(),
      window: { start: -Infinity, count: 0 },
      webhooks: [],
      log: [],
    };
    tenants.set(t.apiKey, t);
    return t;
  }

  function summary(s: MockShipment) {
    return {
      awb: s.awb,
      status: s.status,
      next_attempt: s.next_attempt,
      address: s.address,
      payment_mode: s.payment_mode,
      payment_link: s.payment_link ?? null,
      opted_out: s.opted_out,
    };
  }

  function fullShipment(s: MockShipment) {
    // Like the sandbox: payment_link only appears once one exists.
    const { payment_link, ...rest } = s;
    return payment_link ? { ...rest, payment_link } : rest;
  }

  function closeNdr(t: MockTenant, awb: string) {
    for (const n of t.ndrs) if (n.awb === awb) n.status = "closed";
  }

  async function readBody(req: Request): Promise<Record<string, unknown> | null> {
    const text = await req.text();
    if (!text) return {};
    try {
      const v = JSON.parse(text);
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  /** Applies a write. Returns the response; mutates state only on success. */
  function applyWrite(t: MockTenant, s: MockShipment, action: string, body: Record<string, unknown>): Response {
    const at = new Date(now()).toISOString();
    switch (action) {
      case "reattempt": {
        const date = String(body.date ?? "");
        const slot = String(body.slot ?? "");
        if (!SLOTS.includes(slot as Slot)) return err(422, "BAD_SLOT", "slot must be morning, afternoon or evening");
        const from = istDate(now());
        const to = istDate(now(), 3);
        if (!isRealDate(date) || date < from || date > to) return err(422, "BAD_DATE", `date must be between ${from} and ${to}`);
        if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return err(422, "SUNDAY", "No deliveries on Sunday");
        s.next_attempt = { date, slot: slot as Slot };
        s.status = "REATTEMPT_SCHEDULED";
        const note = typeof body.note === "string" && body.note ? `: ${body.note}` : "";
        s.timeline.push({ at, event: "REATTEMPT_SCHEDULED", detail: `${date} ${slot}${note}` });
        closeNdr(t, s.awb);
        break;
      }
      case "address": {
        const pincode = String(body.pincode ?? "");
        if (!/^\d{6}$/.test(pincode)) return err(422, "BAD_PINCODE", "pincode must be 6 digits");
        if (nonServiceable.has(pincode)) return err(422, "NOT_SERVICEABLE", "We do not deliver to this pincode");
        if (typeof body.line1 !== "string" || !body.line1.trim() || typeof body.city !== "string" || !body.city.trim()) {
          return err(422, "BAD_ADDRESS", "line1 and city are required");
        }
        const landmark = typeof body.landmark === "string" && body.landmark ? body.landmark : null;
        s.address = { line1: body.line1, landmark, city: body.city, pincode };
        // Seen live: an address update does not schedule a re-attempt and keeps status NDR.
        s.timeline.push({ at, event: "ADDRESS_UPDATED", detail: `${body.line1}, ${pincode}` });
        break;
      }
      case "payment-mode": {
        if (body.mode !== "prepaid") return err(422, "BAD_MODE", "Only prepaid is supported");
        s.payment_mode = "PREPAID_PENDING";
        s.payment_link = s.payment_link ?? `https://pay.dellivery.test/l/${s.awb}-${hex(6).toLowerCase()}`;
        s.timeline.push({ at, event: "PAYMENT_LINK_SENT", detail: s.payment_link });
        break;
      }
      case "rto": {
        s.status = "RTO_CONFIRMED";
        s.timeline.push({ at, event: "RTO_CONFIRMED", detail: String(body.reason ?? "") });
        closeNdr(t, s.awb);
        break;
      }
      case "opt-out": {
        s.opted_out = true;
        s.timeline.push({ at, event: "CUSTOMER_OPTED_OUT", detail: "" });
        closeNdr(t, s.awb);
        break;
      }
      default:
        return err(404, "NOT_FOUND", "Route not found");
    }
    return json(200, summary(s));
  }

  async function route(t: MockTenant, req: Request, p: string, url: URL, idemKey: string | null): Promise<Dispatch> {
    const method = req.method.toUpperCase();
    const parts = p.split("/").filter(Boolean); // ["v1", ...]

    if (method === "GET" && p === "/v1/ndr") {
      const status = url.searchParams.get("status");
      const awb = url.searchParams.get("awb");
      const page = Math.max(1, Math.floor(Number(url.searchParams.get("page") ?? 1)) || 1);
      const perPage = Math.min(50, Math.max(1, Math.floor(Number(url.searchParams.get("per_page") ?? 20)) || 20));
      const rows = t.ndrs.filter((n) => (!status || n.status === status) && (!awb || n.awb === awb));
      const data = rows.slice((page - 1) * perPage, page * perPage);
      return {
        response: json(200, { data, page, per_page: perPage, total: rows.length, next_page: page * perPage < rows.length ? page + 1 : null }),
      };
    }
    if (method === "GET" && parts[1] === "shipments" && parts.length === 3) {
      const s = t.shipments.get(decodeURIComponent(parts[2]));
      return { response: s ? json(200, fullShipment(s)) : err(404, "NOT_FOUND", "Shipment not found") };
    }
    if (method === "GET" && parts[1] === "pincodes" && parts.length === 3) {
      const pin = decodeURIComponent(parts[2]);
      const valid = /^\d{6}$/.test(pin);
      return { response: json(200, { pincode: pin, valid, serviceable: valid && !nonServiceable.has(pin) }) };
    }
    if (method !== "POST") return { response: err(404, "NOT_FOUND", "Route not found") };

    // Idempotency-Key is global per tenant: a reused key replays the stored response whatever
    // the path or AWB, and does nothing else. (Reproduced from the live sandbox.)
    if (idemKey && t.idem.has(idemKey)) {
      const stored = t.idem.get(idemKey)!;
      return { response: json(stored.status, stored.body, { "idempotent-replay": "true" }) };
    }
    const body = await readBody(req);
    if (body === null) return { response: err(400, "BAD_REQUEST", "Invalid JSON body") };

    let res: Response;
    if (p === "/v1/webhooks") {
      if (typeof body.url !== "string" || !/^https?:\/\//.test(body.url)) res = err(422, "BAD_URL", "url must be http(s)");
      else {
        if (!t.webhooks.includes(body.url)) t.webhooks.push(body.url);
        res = json(200, { url: body.url });
      }
    } else if (p === "/v1/sandbox/ndr") {
      const reason = String(body.reason_code ?? "");
      if (!REASONS.includes(reason)) res = err(422, "BAD_REASON", `reason_code must be one of ${REASONS.join(", ")}`);
      else {
        const id = hex(7);
        const tpl = t.ndrs[Math.floor(rnd() * t.ndrs.length)];
        const e: MockNdr = {
          ndr_id: `NDRSB${id}`,
          awb: `DLVSB${id}`,
          brand: tpl?.brand ?? "Plum",
          reason_code: reason,
          courier_remark: tpl?.courier_remark ?? "",
          attempt_no: 1,
          attempted_at: new Date(now()).toISOString(),
          payment_mode: "COD",
          cod_amount: tpl?.cod_amount ?? 499,
          customer: {
            name: String(body.customer_name ?? "Customer"),
            phone: `9${Array.from({ length: 9 }, () => Math.floor(rnd() * 10)).join("")}`,
            preferred_language: typeof body.language === "string" ? body.language : null,
          },
          address: tpl ? { ...tpl.address } : { line1: "1, MG Road", city: "Bengaluru", pincode: "560038" },
          items: tpl ? structuredClone(tpl.items) : [],
          status: "open",
        };
        t.ndrs.push(e);
        t.shipments.set(e.awb, shipmentFrom(e));
        const { status: _status, ...event } = e;
        void _status;
        for (const u of t.webhooks) opts.onWebhook?.(u, { event: "ndr.created", data: event });
        res = json(201, event);
      }
    } else if (parts[1] === "shipments" && parts.length === 4) {
      const s = t.shipments.get(decodeURIComponent(parts[2]));
      if (!s) res = err(404, "NOT_FOUND", "Shipment not found");
      else if (s.opted_out) res = err(409, "OPTED_OUT", "Customer has opted out");
      else res = applyWrite(t, s, parts[3], body);
    } else {
      res = err(404, "NOT_FOUND", "Route not found");
    }

    if (idemKey && res.ok) t.idem.set(idemKey, { status: res.status, body: await res.clone().json() });
    // The write is applied (and its key stored); now maybe lose the answer.
    if (res.ok && chaos.lostResponseRate > 0 && rnd() < chaos.lostResponseRate) {
      const modes = chaos.lostResponseModes;
      return { response: res, lost: modes[Math.floor(rnd() * modes.length)] };
    }
    return { response: res };
  }

  async function dispatch(req: Request, pathOverride?: string): Promise<Dispatch> {
    const url = new URL(req.url);
    let p = pathOverride ?? url.pathname;
    const i = p.indexOf("/v1/");
    if (i > 0) p = p.slice(i); // mounted under a prefix, e.g. /api/mock-tms/v1/...
    p = p.replace(/\/+$/, "");
    const method = req.method.toUpperCase();

    if (method === "POST" && p === "/v1/sandbox/tenants") {
      const body = await readBody(req);
      const t = createTenant({ name: typeof body?.name === "string" ? body.name : undefined });
      return { response: json(201, { tenant_id: t.id, api_key: t.apiKey, ndr_events: t.ndrs.length }) };
    }

    const auth = req.headers.get("authorization") ?? "";
    const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const t = key ? tenants.get(key) : undefined;
    if (!t) return { response: err(401, "UNAUTHORIZED", "Missing or invalid API key") };

    const idemKey = req.headers.get("idempotency-key");
    const arrivedAt = now(); // what the TMS rate limiter sees, whatever the latency
    const log = (status: number, outcome: LogEntry["outcome"], replayed?: boolean) =>
      t.log.push({ at: arrivedAt, method, path: p, status, outcome, ...(idemKey ? { idempotencyKey: idemKey } : {}), ...(replayed ? { replayed } : {}) });

    // Fixed window per key, started by the first request after the previous window ended.
    const tNow = arrivedAt;
    if (tNow - t.window.start >= windowMs) t.window = { start: tNow, count: 0 };
    if (t.window.count >= chaos.rateLimitPerMin) {
      const ra = Math.max(1, Math.ceil((t.window.start + windowMs - tNow) / 1000));
      log(429, "rate_limited");
      return { response: err(429, "RATE_LIMITED", `Rate limit exceeded: ${chaos.rateLimitPerMin} requests per minute`, { "retry-after": String(ra) }) };
    }
    t.window.count++;

    if (chaos.errorRate > 0 && rnd() < chaos.errorRate) {
      log(500, "error");
      return { response: err(500, "INTERNAL", "Internal server error") };
    }
    if (chaos.latencyMs > 0) await sleep(chaos.latencyMs);

    const d = await route(t, req, p, url, idemKey);
    log(d.lost ? 0 : d.response.status, d.lost ? "lost" : d.response.ok ? "ok" : "rejected", d.response.headers.get("idempotent-replay") === "true");
    return d;
  }

  /** HTTP-style handler (used by the Next route). A lost response becomes a 500/502/504. */
  async function handle(req: Request, pathOverride?: string): Promise<Response> {
    const d = await dispatch(req, pathOverride);
    if (d.lost === "error500") return err(500, "INTERNAL", "Internal server error");
    if (d.lost === "drop") return err(502, "BAD_GATEWAY", "Upstream connection closed");
    if (d.lost === "hang") return err(504, "GATEWAY_TIMEOUT", "Upstream timed out");
    return d.response;
  }

  return {
    handle,
    dispatch,
    createTenant,
    tenants,
    chaos,
    state: { tenants },
    now,
    setNow(ms: number | null) {
      fixedNow = ms;
    },
    setChaos(c: Partial<typeof chaos>) {
      Object.assign(chaos, c);
    },
    tenant(apiKey: string): MockTenant | undefined {
      return tenants.get(apiKey);
    },
    shipment(apiKey: string, awb: string): MockShipment | undefined {
      return tenants.get(apiKey)?.shipments.get(awb);
    },
    /** Requests the rate limiter let through, max within any fixed window and any sliding 60 s span. */
    stats(apiKey: string) {
      const log = tenants.get(apiKey)?.log ?? [];
      const passed = log.filter((l) => l.outcome !== "rate_limited").map((l) => l.at).sort((a, b) => a - b);
      let maxSliding = 0;
      for (let i = 0, j = 0; i < passed.length; i++) {
        while (passed[i] - passed[j] >= windowMs) j++;
        maxSliding = Math.max(maxSliding, i - j + 1);
      }
      return {
        requests: log.length,
        passed: passed.length,
        rateLimited: log.filter((l) => l.outcome === "rate_limited").length,
        errors: log.filter((l) => l.outcome === "error").length,
        lost: log.filter((l) => l.outcome === "lost").length,
        replays: log.filter((l) => l.replayed).length,
        maxInSlidingWindow: maxSliding,
      };
    },
  };
}

export type MockTms = ReturnType<typeof createMockTms>;

/**
 * A fetch-compatible function backed by the mock, for tests. A lost response surfaces exactly
 * as a real client would see it: a 500, `TypeError('fetch failed')`, or no answer until the
 * caller's AbortSignal fires.
 */
export function createMockFetch(mock: MockTms) {
  return async function mockFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (signal?.aborted) throw new DOMException("This operation was aborted", "AbortError");
    const d = await mock.dispatch(req);
    if (d.lost === "error500") return err(500, "INTERNAL", "Internal server error");
    if (d.lost === "drop") throw new TypeError("fetch failed");
    if (d.lost === "hang") {
      return new Promise<Response>((_, reject) => {
        if (signal?.aborted) return reject(new DOMException("This operation was aborted", "AbortError"));
        signal?.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")), { once: true });
      });
    }
    return d.response;
  };
}
