import { randomUUID } from "node:crypto";
import { idempotencyKey, tenantIdFromKey } from "./idempotency";
import type { WriteLedger } from "./ledger";
import { realSleep, type RateLimiter } from "./rateLimiter";
import { isApplied } from "./verify";
import {
  TmsError,
  type NdrEvent,
  type NdrPage,
  type PincodeCheck,
  type Shipment,
  type TmsCallEvent,
  type TmsEvent,
  type WriteAction,
  type WriteOutcome,
} from "./types";

export const SANDBOX_BASE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Stable id for this key in our DB; defaults to sha256(apiKey) first 24 hex (never the key). */
  tenantId?: string;
  limiter: RateLimiter;
  ledger: WriteLedger;
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** HTTP attempts per call (reads and writes). Default 8. */
  maxAttempts?: number;
  /** Per-HTTP-attempt timeout. Default 8000 ms. */
  requestTimeoutMs?: number;
  /** Overall budget of a read call, retries included. Default 25 s. */
  readDeadlineMs?: number;
  /** Overall budget of a write call, retries and verification reads included. Default 40 s. */
  writeDeadlineMs?: number;
  backoffBaseMs?: number;
  backoffCapMs?: number;
  onEvent?: (e: TmsEvent) => void;
}

const WRITE_PATHS: Record<WriteAction["kind"], string> = {
  reattempt: "reattempt",
  address: "address",
  payment_mode: "payment-mode",
  rto: "rto",
  opt_out: "opt-out",
};

type Attempt = (
  | { kind: "response"; status: number; body: unknown; headers: Headers }
  | { kind: "network_error"; message: string }
  | { kind: "timeout" }
) & { event?: TmsCallEvent };

const TIMEOUT = Symbol("timeout");

// Writes to one shipment are serialized within the process, across every client instance, so
// two different reattempts for the same AWB can never race past the ledger's guard.
const awbLocks = new Map<string, Promise<void>>();

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = awbLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  awbLocks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (awbLocks.get(key) === tail) awbLocks.delete(key);
  }
}

function errorOf(body: unknown, status: number): { code: string; message: string } {
  const e = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return {
    code: typeof e?.code === "string" ? e.code : `HTTP_${status}`,
    message: typeof e?.message === "string" ? e.message : `TMS answered ${status}`,
  };
}

function retryAfterSec(headers: Headers, fallback = 5): number {
  const v = headers.get("retry-after");
  if (!v) return fallback;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, Math.ceil((d - Date.now()) / 1000)) : fallback;
}

/** Paths go into events and logs; a pincode is part of an address, so it is masked. */
function safePath(path: string): string {
  return path.replace(/^\/v1\/pincodes\/[^/?]+/, "/v1/pincodes/:pincode");
}

export class TmsClient {
  readonly tenantId: string;
  private baseUrl: string;
  private apiKey: string;
  private limiter: RateLimiter;
  private ledger: WriteLedger;
  private fetchImpl: FetchLike;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private customSleep: boolean;
  private random: () => number;
  private maxAttempts: number;
  private requestTimeoutMs: number;
  private readDeadlineMs: number;
  private writeDeadlineMs: number;
  private backoffBaseMs: number;
  private backoffCapMs: number;
  private onEvent?: (e: TmsEvent) => void;

  constructor(o: TmsClientOptions) {
    this.baseUrl = o.baseUrl.replace(/\/+$/, "");
    this.apiKey = o.apiKey;
    this.tenantId = o.tenantId ?? tenantIdFromKey(o.apiKey);
    this.limiter = o.limiter;
    this.ledger = o.ledger;
    this.fetchImpl = o.fetchImpl ?? ((i, init) => fetch(i, init));
    this.now = o.now ?? Date.now;
    this.customSleep = !!o.sleep;
    this.sleep = o.sleep ?? realSleep;
    this.random = o.random ?? Math.random;
    this.maxAttempts = o.maxAttempts ?? 8;
    this.requestTimeoutMs = o.requestTimeoutMs ?? 8000;
    this.readDeadlineMs = o.readDeadlineMs ?? 25_000;
    this.writeDeadlineMs = o.writeDeadlineMs ?? 40_000;
    this.backoffBaseMs = o.backoffBaseMs ?? 300;
    this.backoffCapMs = o.backoffCapMs ?? 4000;
    this.onEvent = o.onEvent;
  }

  // ---------------------------------------------------------------- reads

  listNdr(q: { status?: "open" | "closed"; page?: number; perPage?: number; awb?: string; deadlineMs?: number } = {}): Promise<NdrPage> {
    const p = new URLSearchParams();
    if (q.status) p.set("status", q.status);
    if (q.page) p.set("page", String(q.page));
    if (q.perPage) p.set("per_page", String(q.perPage));
    if (q.awb) p.set("awb", q.awb);
    const qs = p.toString();
    return this.call<NdrPage>("GET", `/v1/ndr${qs ? `?${qs}` : ""}`, { deadlineMs: q.deadlineMs });
  }

  /** Walks the feed by following next_page until null. Never assumes a page size. */
  async *iterateNdr(q: { status?: "open" | "closed"; perPage?: number } = {}): AsyncGenerator<NdrEvent> {
    let page: number | null = 1;
    const seen = new Set<number>();
    while (page != null && !seen.has(page)) {
      seen.add(page); // a buggy next_page pointing backwards must not loop forever
      const res: NdrPage = await this.listNdr({ ...q, page });
      for (const e of res.data ?? []) yield e;
      page = res.next_page ?? null;
    }
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    // No status filter: the sandbox then returns open and closed events.
    const res = await this.listNdr({ awb });
    return res.data?.find((e) => e.awb === awb) ?? null;
  }

  getShipment(awb: string, opts: { deadlineMs?: number } = {}): Promise<Shipment> {
    return this.call<Shipment>("GET", `/v1/shipments/${encodeURIComponent(awb)}`, opts);
  }

  checkPincode(pincode: string): Promise<PincodeCheck> {
    return this.call<PincodeCheck>("GET", `/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  registerWebhook(url: string): Promise<{ url: string }> {
    return this.call("POST", "/v1/webhooks", { body: { url }, idemKey: `wh-${randomUUID()}` });
  }

  /** Sandbox only: creates a fresh NDR. A random key per call makes its retries safe. */
  createSandboxNdr(input: { reason_code: string; language: string; customer_name: string }, opts: { deadlineMs?: number } = {}): Promise<NdrEvent> {
    return this.call("POST", "/v1/sandbox/ndr", { body: input, idemKey: `sbx-${randomUUID()}`, deadlineMs: opts.deadlineMs });
  }

  static async createTenant(
    baseUrl: string,
    name: string,
    fetchImpl: FetchLike = (i, init) => fetch(i, init),
  ): Promise<{ tenant_id: string; api_key: string; ndr_events: number }> {
    let last = "";
    for (let i = 0; i < 3; i++) {
      try {
        const res = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/v1/sandbox/tenants`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ name }),
        });
        const body = await res.json().catch(() => null);
        if (res.ok) return body as { tenant_id: string; api_key: string; ndr_events: number };
        const e = errorOf(body, res.status);
        if (res.status < 500) throw new TmsError(res.status, e.code, e.message);
        last = e.message;
      } catch (e) {
        if (e instanceof TmsError) throw e;
        last = (e as Error).message;
      }
      await realSleep(500 * (i + 1));
    }
    throw new TmsError(503, "TMS_UNAVAILABLE", last);
  }

  /** Generic call with retries: 5xx / network / timeout are retried with backoff, 429 waits Retry-After, other 4xx throw. */
  private async call<T>(
    method: string,
    path: string,
    o: { body?: unknown; idemKey?: string; deadlineMs?: number } = {},
  ): Promise<T> {
    const deadlineAt = this.now() + (o.deadlineMs ?? this.readDeadlineMs);
    let last = "no attempt made";
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const r = await this.attempt(method, path, o.body, o.idemKey, deadlineAt, attempt);
      if (r.kind === "response") {
        if (r.status >= 200 && r.status < 300) return r.body as T;
        const e = errorOf(r.body, r.status);
        if (r.status === 429) {
          const ra = retryAfterSec(r.headers);
          const until = this.now() + ra * 1000;
          await this.limiter.block(this.tenantId, until);
          if (until > deadlineAt) throw new TmsError(429, "RATE_LIMITED", e.message, ra);
          last = "429 RATE_LIMITED";
          continue; // the limiter makes the next acquire wait until `until`
        }
        if (r.status < 500) throw new TmsError(r.status, e.code, e.message);
        last = `${r.status} ${e.code}`;
      } else {
        last = r.kind === "timeout" ? "timeout" : `network error: ${r.message}`;
      }
      if (attempt === this.maxAttempts) break;
      const delay = this.backoff(attempt);
      if (this.now() + delay >= deadlineAt) break;
      await this.sleep(delay);
    }
    throw new TmsError(503, "TMS_UNAVAILABLE", `TMS unavailable after retries (${last})`);
  }

  /** Exponential backoff with full jitter: uniform in [0, min(cap, base * 2^(n-1))]. */
  private backoff(n: number): number {
    return Math.floor(this.random() * Math.min(this.backoffCapMs, this.backoffBaseMs * 2 ** (n - 1)));
  }

  /** One HTTP attempt: takes a rate-limit slot, enforces a timeout, never throws for transport errors. */
  private async attempt(
    method: string,
    path: string,
    body: unknown,
    idemKey: string | undefined,
    deadlineAt: number,
    attemptNo: number,
    extra: Partial<TmsCallEvent> = {},
    deferEvent = false,
  ): Promise<Attempt> {
    await this.limiter.acquire(this.tenantId, deadlineAt); // throws RATE_BUDGET_EXHAUSTED
    const started = this.now();
    const timeoutMs = Math.max(1, Math.min(this.requestTimeoutMs, deadlineAt - started));
    const headers: Record<string, string> = { authorization: `Bearer ${this.apiKey}`, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (idemKey) headers["idempotency-key"] = idemKey;
    const ctrl = new AbortController();

    const fetchP = this.fetchImpl(this.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    }).then(async (res) => {
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { res, parsed };
    });

    let cancelTimer = () => {};
    const timerP = new Promise<typeof TIMEOUT>((resolve) => {
      if (this.customSleep) {
        void this.sleep(timeoutMs).then(() => resolve(TIMEOUT));
      } else {
        const h = setTimeout(() => resolve(TIMEOUT), timeoutMs);
        cancelTimer = () => clearTimeout(h);
      }
    });

    let out: Attempt;
    try {
      const r = await Promise.race([fetchP, timerP]);
      if (r === TIMEOUT) {
        ctrl.abort();
        fetchP.catch(() => {});
        out = { kind: "timeout" };
      } else {
        out = { kind: "response", status: r.res.status, body: r.parsed, headers: r.res.headers };
      }
    } catch (e) {
      out = { kind: "network_error", message: (e as Error)?.message ?? String(e) };
    } finally {
      cancelTimer();
    }

    const replay = out.kind === "response" && out.headers.get("idempotent-replay") === "true";
    const event: TmsCallEvent = {
      type: "tms_call",
      method,
      path: safePath(path),
      status: out.kind === "response" ? out.status : out.kind,
      attempt: attemptNo,
      ms: this.now() - started,
      ...(idemKey ? { idempotencyKey: idemKey } : {}),
      ...(replay ? { replayed: true } : {}),
      ...extra,
    };
    // A deferred event is emitted by the caller once it knows more (e.g. verifiedByRead).
    if (deferEvent) out.event = event;
    else this.emit(event);
    return out;
  }

  private emit(e: TmsEvent) {
    try {
      this.onEvent?.(e);
    } catch {
      // observability must never break a write
    }
  }

  // ---------------------------------------------------------------- writes

  /**
   * Applies one business action to a shipment exactly once, even when the TMS loses responses.
   *
   * 1. The Idempotency-Key is derived from (tenant, awb, action, payload), so every retry, from
   *    any instance, carries the same key and the TMS applies it at most once.
   * 2. The ledger short-circuits writes that already succeeded and refuses a second, different
   *    reattempt (never double-book) or any write after RTO / opt-out.
   * 3. An ambiguous failure (5xx, dropped connection, timeout) is assumed to MAY have landed:
   *    we read the shipment back before retrying, and retry with the same key only if not.
   */
  async write(awb: string, action: WriteAction, opts: { deadlineMs?: number } = {}): Promise<WriteOutcome> {
    const deadlineAt = this.now() + (opts.deadlineMs ?? this.writeDeadlineMs);
    const key = idempotencyKey(this.tenantId, awb, action);
    return withLock(`${this.tenantId}|${awb}`, () => this.writeLocked(awb, action, key, deadlineAt));
  }

  private async writeLocked(awb: string, action: WriteAction, key: string, deadlineAt: number): Promise<WriteOutcome> {
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${WRITE_PATHS[action.kind]}`;
    const done = (o: WriteOutcome, result: "succeeded" | "cached" | "failed" | "blocked" | "unknown"): WriteOutcome => {
      this.emit({
        type: "tms_write",
        awb,
        action: action.kind,
        idempotencyKey: key,
        result,
        attempts: o.attempts,
        ...(o.ok ? { replayed: o.replayed, verifiedByRead: o.verifiedByRead } : { code: o.code }),
      });
      return o;
    };

    const existing = await this.ledger.get(key);
    if (existing?.status === "succeeded") {
      return done({ ok: true, shipment: existing.response, replayed: true, verifiedByRead: false, attempts: 0, idempotencyKey: key }, "cached");
    }

    const blocker = await this.ledger.claim({ idempotencyKey: key, tenantId: this.tenantId, awb, kind: action.kind, payload: action.payload });
    if (blocker) {
      const code =
        blocker.kind === "rto" || blocker.kind === "opt_out"
          ? "SHIPMENT_CLOSED"
          : blocker.status === "succeeded"
            ? "ALREADY_RESCHEDULED"
            : "RESCHEDULE_PENDING";
      const message =
        code === "SHIPMENT_CLOSED"
          ? `shipment already has a confirmed ${blocker.kind}; no further writes`
          : code === "ALREADY_RESCHEDULED"
            ? "a different re-attempt is already scheduled for this shipment"
            : "a different re-attempt for this shipment may already have landed and is being confirmed";
      return done({ ok: false, permanent: true, status: 409, code, message, attempts: 0, idempotencyKey: key }, "blocked");
    }

    let attempts = 0;
    let last = "no attempt made";

    // Returns an outcome if the read settles the write, else null (not applied, or read inconclusive).
    const verify = async (): Promise<WriteOutcome | null> => {
      const r = await this.attempt("GET", `/v1/shipments/${encodeURIComponent(awb)}`, undefined, undefined, deadlineAt, 1, {
        note: "verify_after_ambiguous_write",
        idempotencyKey: key,
      }, true).catch(() => null); // no rate-limit slot left: inconclusive
      if (!r) return null;
      const applied = r.kind === "response" && r.status === 200 && isApplied(action, r.body as Shipment);
      if (r.event) this.emit(applied ? { ...r.event, verifiedByRead: true } : r.event);
      if (r.kind !== "response") return null;
      if (r.status === 429) {
        await this.limiter.block(this.tenantId, this.now() + retryAfterSec(r.headers) * 1000);
        return null;
      }
      if (r.status === 404) {
        await this.ledger.markFailed(key, 404, "NOT_FOUND");
        return done({ ok: false, permanent: true, status: 404, code: "NOT_FOUND", message: "shipment not found", attempts, idempotencyKey: key }, "failed");
      }
      if (applied) {
        await this.ledger.markSucceeded(key, r.body as Shipment, 200);
        return done({ ok: true, shipment: r.body as Shipment, replayed: false, verifiedByRead: true, attempts, idempotencyKey: key }, "succeeded");
      }
      return null;
    };

    // A previous attempt (this process, another instance, a crash) may have landed already.
    if (existing && (existing.status === "pending" || existing.status === "unknown")) {
      const v = await verify();
      if (v) return v;
    }

    while (attempts < this.maxAttempts && this.now() < deadlineAt) {
      attempts++;
      await this.ledger.incrementAttempts(key);
      let r: Attempt;
      try {
        r = await this.attempt("POST", path, action.payload, key, deadlineAt, attempts);
      } catch (e) {
        if (e instanceof TmsError && e.code === "RATE_BUDGET_EXHAUSTED") {
          attempts--; // nothing was sent
          last = "rate budget exhausted before the deadline";
          break;
        }
        throw e;
      }

      if (r.kind === "response" && r.status >= 200 && r.status < 300) {
        const replayed = r.headers.get("idempotent-replay") === "true";
        await this.ledger.markSucceeded(key, r.body as Shipment, r.status);
        return done({ ok: true, shipment: (r.body as Shipment) ?? null, replayed, verifiedByRead: false, attempts, idempotencyKey: key }, "succeeded");
      }

      if (r.kind === "response" && r.status === 429) {
        // A 429 means the TMS did not process the request: wait and resend the same key.
        const until = this.now() + retryAfterSec(r.headers) * 1000;
        await this.limiter.block(this.tenantId, until);
        last = "429 RATE_LIMITED";
        if (until >= deadlineAt) break;
        continue;
      }

      if (r.kind === "response" && r.status < 500) {
        const e = errorOf(r.body, r.status);
        if (action.kind === "opt_out" && r.status === 409 && e.code === "OPTED_OUT") {
          // The goal state (customer opted out) already holds, e.g. our earlier attempt landed.
          await this.ledger.markSucceeded(key, null, r.status);
          return done({ ok: true, shipment: null, replayed: false, verifiedByRead: false, attempts, idempotencyKey: key }, "succeeded");
        }
        await this.ledger.markFailed(key, r.status, e.code);
        return done({ ok: false, permanent: true, status: r.status, code: e.code, message: e.message, attempts, idempotencyKey: key }, "failed");
      }

      // Ambiguous: 5xx, connection dropped or timed out. The write may have been applied.
      last =
        r.kind === "response" ? `${r.status} ${errorOf(r.body, r.status).code}` : r.kind === "timeout" ? "timeout" : `network error: ${r.message}`;
      await this.ledger.markUnknown(key, last);
      const v = await verify();
      if (v) return v;
      if (attempts >= this.maxAttempts) break;
      const delay = this.backoff(attempts);
      if (this.now() + delay >= deadlineAt) break;
      await this.sleep(delay);
    }

    // Out of time: the row stays pending/unknown and resumeUnresolvedWrites will finish it
    // later with the same key, so the caller must not treat this as "not applied".
    return done(
      { ok: false, permanent: false, code: "TMS_UNAVAILABLE", message: `TMS write not confirmed (${last}); will be retried with the same key`, attempts, idempotencyKey: key },
      "unknown",
    );
  }
}
