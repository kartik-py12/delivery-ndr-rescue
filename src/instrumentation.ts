// Runs once per server instance: bring the schema up to date before serving requests.
// Migrations are idempotent and guarded by an advisory lock, so concurrent cold starts are safe.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  const { getPool } = await import("@/lib/db");
  const { migrate } = await import("@/lib/db/migrate");
  try {
    // Bounded: a slow or locked database must not keep the instance from serving at all.
    const applied = await Promise.race([
      migrate(getPool()),
      new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error("migration timed out after 20s")), 20_000)),
    ]);
    if (applied.length) console.log(`[migrate] applied ${applied.join(", ")}`);
  } catch (e) {
    console.error("[migrate] failed", e instanceof Error ? e.message : e);
  }
}
