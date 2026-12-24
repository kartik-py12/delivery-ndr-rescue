// Versioned brand rules against a real Postgres (skipped when it isn't running).
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "@/lib/db/migrate";
import { setPoolForTests } from "@/lib/db";
import { resolveBrandConfig } from "@/lib/brands/config";
import { listBrandConfigs, listBrandVersions, restoreBrandVersion, saveBrandConfig, saveBrandRules } from "@/lib/ops/brands";

const URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
const BRAND = "rulestest-brand";
let pool: Pool | null = null;

beforeAll(async () => {
  const p = new Pool({ connectionString: URL, max: 4, connectionTimeoutMillis: 2000 });
  try {
    await p.query("SELECT 1");
    await migrate(p);
    pool = p;
    setPoolForTests(p);
  } catch (e) {
    console.warn(`[rules-store] skipping: Postgres at ${URL} unreachable (${(e as Error).message})`);
    await p.end().catch(() => {});
  }
});

afterAll(async () => {
  if (pool) {
    await pool.query("DELETE FROM brand_config_versions WHERE brand = $1", [BRAND]);
    await pool.query("DELETE FROM brand_configs WHERE brand = $1", [BRAND]);
    setPoolForTests(null);
    await pool.end();
  }
});

beforeEach(async () => {
  if (!pool) return;
  await pool.query("DELETE FROM brand_config_versions WHERE brand = $1", [BRAND]);
  await pool.query("DELETE FROM brand_configs WHERE brand = $1", [BRAND]);
});

describe("brand rules versions", () => {
  it("saves each change as a new version with who and why, and lists the brand", async ({ skip }) => {
    if (!pool) skip();
    const v1 = await saveBrandRules({ ...resolveBrandConfig(BRAND), tone: "formal" }, "ritu", "Formal for launch");
    const v2 = await saveBrandRules({ ...resolveBrandConfig(BRAND), tone: "formal", allowedSlots: ["evening"] }, "fatima", null);
    expect(v1).toMatchObject({ ok: true, version: 1 });
    expect(v2).toMatchObject({ ok: true, version: 2 });
    const versions = await listBrandVersions(BRAND);
    expect(versions.map((v) => [v.version, v.changedBy, v.changeNote])).toEqual([
      [2, "fatima", null],
      [1, "ritu", "Formal for launch"],
    ]);
    const live = (await listBrandConfigs()).find((b) => b.brand === BRAND);
    expect(live).toMatchObject({ stored: true, version: 2, allowedSlots: ["evening"], tone: "formal" });
  });

  it("refuses an invalid profile and writes nothing", async ({ skip }) => {
    if (!pool) skip();
    const res = await saveBrandRules({ ...resolveBrandConfig(BRAND), reattemptWindowDays: 5 }, "ritu", null);
    expect(res.ok).toBe(false);
    expect(await listBrandVersions(BRAND)).toEqual([]);
  });

  it("restores an old version as a new one, so history is never rewritten", async ({ skip }) => {
    if (!pool) skip();
    await saveBrandRules({ ...resolveBrandConfig(BRAND), maxOffTopicTurns: 2 }, "ritu", null);
    await saveBrandRules({ ...resolveBrandConfig(BRAND), maxOffTopicTurns: 1 }, "ritu", null);
    const res = await restoreBrandVersion(BRAND, 1, "fatima");
    expect(res).toMatchObject({ ok: true, version: 3 });
    const [latest] = await listBrandVersions(BRAND);
    expect(latest).toMatchObject({ version: 3, changedBy: "fatima", changeNote: "Restored v1" });
    expect(latest.config.maxOffTopicTurns).toBe(2);
    expect(await restoreBrandVersion(BRAND, 99, "fatima")).toMatchObject({ ok: false, notFound: true });
  });

  it("legacy /api/ops/brands saves merge over DIY fields instead of wiping them", async ({ skip }) => {
    if (!pool) skip();
    await saveBrandRules({ ...resolveBrandConfig(BRAND), blockedPhrases: ["legal notice"] }, "ritu", null);
    const cfg = resolveBrandConfig(BRAND);
    await saveBrandConfig({ brand: BRAND, displayName: "Renamed", tone: cfg.tone, allowedActions: cfg.allowedActions, languages: cfg.languages, reminderAfterMinutes: 45, handoffAfterReminderMinutes: 60, opsContact: cfg.opsContact }, "ritu");
    const [latest] = await listBrandVersions(BRAND);
    expect(latest.config).toMatchObject({ displayName: "Renamed", reminderAfterMinutes: 45, blockedPhrases: ["legal notice"] });
  });
});
