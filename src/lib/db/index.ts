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

export const sql: Sql = (text, params) => getPool().query(text, params as unknown[]);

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
