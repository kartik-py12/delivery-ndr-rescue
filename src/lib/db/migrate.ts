import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Pool } from "pg";

/** Applies db/migrations/*.sql in name order, once each. Safe to run on every boot. */
export async function migrate(pool: Pool, dir = path.join(process.cwd(), "db", "migrations")): Promise<string[]> {
  const client = await pool.connect();
  try {
    // One transaction with a transaction-scoped lock: safe behind PgBouncer (transaction pooling),
    // and concurrent cold starts simply wait, then see the migrations already applied.
    await client.query("BEGIN");
    // Fail fast rather than block server start-up if another instance holds the lock for long.
    await client.query("SET LOCAL lock_timeout = '15s'");
    // Key 'ndr-migrate-v2': an earlier session-scoped lock on 424242 may be stranded behind PgBouncer.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('ndr-migrate-v2'))");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    const done = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    const applied: string[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      await client.query(readFileSync(path.join(dir, file), "utf8"));
      await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
      applied.push(file);
    }
    await client.query("COMMIT");
    return applied;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
