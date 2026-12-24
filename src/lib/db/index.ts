import { Pool, type PoolClient, type QueryResultRow } from "pg";

// One pool per server instance. On Vercel, DATABASE_URL should be the pooled (pgbouncer) Neon URL.
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    pool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX ?? 5),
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
}
