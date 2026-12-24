// The once-a-minute slot for the periodic work, against a real Postgres (skipped without one).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { claimTickSlot } from "@/lib/conversation/autotick";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool;
let dbOk = true;

beforeAll(async () => {
  pool = new Pool({ connectionString: URL_ });
  try {
    await pool.query("SELECT 1");
  } catch {
    dbOk = false;
    return;
  }
  setPoolForTests(pool);
  await migrate(pool);
});

afterAll(async () => {
  setPoolForTests(null);
  await pool?.end();
});

describe("claimTickSlot", () => {
  it("lets exactly one of many concurrent callers run, then none until the interval passes", async (ctx) => {
    if (!dbOk) return ctx.skip();
    await sql(`DELETE FROM poll_state WHERE tms_key_id = '__auto_tick__'`);
    const wins = await Promise.all(Array.from({ length: 8 }, () => claimTickSlot(60)));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(await claimTickSlot(60)).toBe(false);
    await sql(`UPDATE poll_state SET last_polled_at = now() - interval '61 seconds' WHERE tms_key_id = '__auto_tick__'`);
    expect(await claimTickSlot(60)).toBe(true);
  });
});
