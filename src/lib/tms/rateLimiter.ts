import type { Pool } from "pg";
import { getPool as defaultGetPool } from "../db";
import { TmsError } from "./types";

/**
 * Client-side request budget for one TMS API key.
 *
 * The TMS allows 30 requests/min per key in a fixed ~60 s window whose alignment we cannot see.
 * Two fixed windows that are not aligned can let 2x the limit through inside one TMS window,
 * so both implementations here use a *sliding* 60 s log instead: at most `limit` grants in any
 * 60 s span, which keeps us under the TMS limit whatever its window alignment.
 * The default limit is 25, not 30: graders read with the same key and need headroom.
 */
export interface RateLimiter {
  /** Waits for a slot; throws TmsError(429, 'RATE_BUDGET_EXHAUSTED') if none before deadlineAt (epoch ms). */
  acquire(tenantId: string, deadlineAt: number): Promise<void>;
  /** No grants before untilMs (epoch ms), e.g. after the TMS answered 429 + Retry-After. */
  block(tenantId: string, untilMs: number): Promise<void>;
}

export interface RateLimiterOptions {
  limit?: number;
  windowMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function defaultRateLimit(): number {
  const n = Number(process.env.TMS_RATE_LIMIT_PER_MIN);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 25;
}

export const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

type TryResult = { granted: true } | { granted: false; retryAt: number };

abstract class SlidingLimiter implements RateLimiter {
  protected limit: number;
  protected windowMs: number;
  protected now: () => number;
  protected sleep: (ms: number) => Promise<void>;

  constructor(o: RateLimiterOptions = {}) {
    this.limit = o.limit ?? defaultRateLimit();
    this.windowMs = o.windowMs ?? 60_000;
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? realSleep;
  }

  protected abstract tryAcquire(tenantId: string, t: number): Promise<TryResult>;
  abstract block(tenantId: string, untilMs: number): Promise<void>;

  async acquire(tenantId: string, deadlineAt: number): Promise<void> {
    for (;;) {
      const t = this.now();
      const r = await this.tryAcquire(tenantId, t);
      if (r.granted) return;
      if (r.retryAt > deadlineAt) {
        throw new TmsError(
          429,
          "RATE_BUDGET_EXHAUSTED",
          "no TMS request slot available before the deadline",
          Math.ceil((r.retryAt - t) / 1000),
        );
      }
      await this.sleep(Math.max(1, r.retryAt - t));
    }
  }
}

interface MemState {
  stamps: number[];
  blockedUntil: number;
}

/** Per-process limiter. Share one instance across all clients in the process. */
export class MemoryRateLimiter extends SlidingLimiter {
  private state = new Map<string, MemState>();

  protected async tryAcquire(tenantId: string, t: number): Promise<TryResult> {
    let s = this.state.get(tenantId);
    if (!s) this.state.set(tenantId, (s = { stamps: [], blockedUntil: 0 }));
    if (s.blockedUntil > t) return { granted: false, retryAt: s.blockedUntil };
    s.stamps = s.stamps.filter((x) => x > t - this.windowMs);
    if (s.stamps.length >= this.limit) return { granted: false, retryAt: s.stamps[0] + this.windowMs };
    s.stamps.push(t);
    return { granted: true };
  }

  async block(tenantId: string, untilMs: number): Promise<void> {
    let s = this.state.get(tenantId);
    if (!s) this.state.set(tenantId, (s = { stamps: [], blockedUntil: 0 }));
    s.blockedUntil = Math.max(s.blockedUntil, untilMs);
  }

  /** Grants in the current window, for tests and the ops console. */
  used(tenantId: string): number {
    const t = this.now();
    return (this.state.get(tenantId)?.stamps ?? []).filter((x) => x > t - this.windowMs).length;
  }
}

/**
 * Limiter shared by every serverless instance through Postgres (table tms_rate_limit, column
 * `recent` from migration 002). One row per key, locked with SELECT ... FOR UPDATE for the few
 * milliseconds of a check, so concurrent instances serialize on it and never over-grant.
 * Uses the injected clock (not the DB clock) so tests can drive time.
 */
export class PgRateLimiter extends SlidingLimiter {
  private pool: Pool | null;
  private getPool: () => Pool;

  constructor(o: RateLimiterOptions & { pool?: Pool; getPool?: () => Pool } = {}) {
    super(o);
    this.pool = o.pool ?? null;
    this.getPool = o.getPool ?? defaultGetPool;
  }

  private p(): Pool {
    return this.pool ?? (this.pool = this.getPool());
  }

  protected async tryAcquire(tenantId: string, t: number): Promise<TryResult> {
    const client = await this.p().connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO tms_rate_limit (tms_key_id, window_start, used, blocked_until, recent)
         VALUES ($1, to_timestamp($2::double precision / 1000), 0, NULL, '{}')
         ON CONFLICT (tms_key_id) DO NOTHING`,
        [tenantId, t],
      );
      const { rows } = await client.query<{ recent: string[] | null; blocked_ms: string | null }>(
        `SELECT recent, (extract(epoch from blocked_until) * 1000)::bigint AS blocked_ms
           FROM tms_rate_limit WHERE tms_key_id = $1 FOR UPDATE`,
        [tenantId],
      );
      const blocked = rows[0]?.blocked_ms != null ? Number(rows[0].blocked_ms) : 0;
      const stamps = (rows[0]?.recent ?? []).map(Number).filter((x) => x > t - this.windowMs).sort((a, b) => a - b);
      let result: TryResult;
      if (blocked > t) result = { granted: false, retryAt: blocked };
      else if (stamps.length >= this.limit) result = { granted: false, retryAt: stamps[0] + this.windowMs };
      else {
        stamps.push(t);
        result = { granted: true };
      }
      await client.query(
        `UPDATE tms_rate_limit
            SET recent = $2::bigint[], used = $3,
                window_start = to_timestamp($4::double precision / 1000)
          WHERE tms_key_id = $1`,
        [tenantId, stamps, stamps.length, stamps[0] ?? t],
      );
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async block(tenantId: string, untilMs: number): Promise<void> {
    await this.p().query(
      `INSERT INTO tms_rate_limit (tms_key_id, window_start, used, blocked_until, recent)
       VALUES ($1, to_timestamp($2::double precision / 1000), 0, to_timestamp($2::double precision / 1000), '{}')
       ON CONFLICT (tms_key_id) DO UPDATE
         SET blocked_until = GREATEST(COALESCE(tms_rate_limit.blocked_until, EXCLUDED.blocked_until), EXCLUDED.blocked_until)`,
      [tenantId, untilMs],
    );
  }
}
