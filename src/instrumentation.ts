// Runs once per server instance: bring the schema up to date before serving requests.
// Migrations are idempotent and guarded by an advisory lock, so concurrent cold starts are safe.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  const { getPool } = await import("@/lib/db");
  const { migrate } = await import("@/lib/db/migrate");
  try {
    const applied = await migrate(getPool());
    if (applied.length) console.log(`[migrate] applied ${applied.join(", ")}`);
  } catch (e) {
    console.error("[migrate] failed", e instanceof Error ? e.message : e);
  }
}
