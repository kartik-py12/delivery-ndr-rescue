import { Pool, type PoolClient, type QueryResultRow } from "pg";

// One pool per server instance. On Vercel, DATABASE_URL should be the pooled (pgbouncer) Neon URL.
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    pool = new Pool({
      connectionString: url,
      max: positiveInt(process.env.PG_POOL_MAX, 5),
      // Never queue forever for a connection or wait forever on a query: fail the request instead.
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

export type Sql = <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }>;

/** Queries slower than this are logged (statement head only, never parameters), to find slow paths. */
const SLOW_QUERY_MS = 250;

export const sql: Sql = async (text, params) => {
  const started = performance.now();
  try {
    return await getPool().query(text, params as unknown[]);
  } finally {
    const ms = Math.round(performance.now() - started);
    if (ms >= SLOW_QUERY_MS) console.warn(`[db] slow ${ms}ms: ${text.replace(/\s+/g, " ").trim().slice(0, 90)}`);
  }
};

/** Region token of the database host (e.g. "us-east-1"), never the URL itself. */
export function dbRegion(url = process.env.DATABASE_URL ?? ""): string | null {
  try {
    const host = new URL(url).hostname;
    const m = /\.([a-z]{2}-[a-z]+-\d)\./.exec(host);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Round-trip timings for the health check: a fresh connection, then three pings on it. */
export async function dbTimings(): Promise<{ connectMs: number; pingMs: number[] }> {
  const t0 = performance.now();
  const client = await getPool().connect();
  try {
    const connectMs = Math.round(performance.now() - t0);
    const pingMs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      await client.query("SELECT 1");
      pingMs.push(Math.round(performance.now() - t));
    }
    return { connectMs, pingMs };
  } finally {
    client.release();
  }
}

export async function tx<T>(fn: (q: Sql, client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const q: Sql = (text, params) => client.query(text, params as unknown[]);
    const out = await fn(q, client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** For tests: point the module at a specific pool. */
export function setPoolForTests(p: Pool | null) {
  pool = p;
  lockPool = null;
}

// Locks need a real session: Neon's pooled URL runs PgBouncer in transaction mode, where a session
// advisory lock can be taken on one server connection and "released" on another, leaving it held.
// So locks are transaction-scoped (pg_advisory_xact_lock) on a dedicated client, preferably over the
// direct (unpooled) URL, with a lock_timeout so a stuck lock fails fast instead of hanging a request.
let lockPool: Pool | null = null;
function getLockPool(): Pool {
  if (pool && !process.env.DATABASE_URL_UNPOOLED) return getPool();
  if (!lockPool) {
    const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    lockPool = new Pool({
      connectionString: url,
      max: positiveInt(process.env.PG_LOCK_POOL_MAX, 3),
      connectionTimeoutMillis: 10_000,
      ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined,
    });
  }
  return lockPool;
}

/** Runs fn while holding a transaction-scoped advisory lock on `key` (released at COMMIT/ROLLBACK). */
export async function withAdvisoryLock<T>(key: string, fn: () => Promise<T>, timeoutMs = 25_000): Promise<T> {
  const client = await getLockPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL lock_timeout = '${Math.max(1, Math.floor(timeoutMs))}ms'`);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    const out = await fn();
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Parses a pool size from the environment; empty, zero or junk falls back to the default. */
export function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n > 0 ? n : fallback;
}
