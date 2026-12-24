import { sql } from "@/lib/db";
import { runTick, type TickResult } from "./service";

/** Reserved poll_state row that records when the periodic work last ran. */
const SLOT_KEY = "__auto_tick__";
export const AUTO_TICK_MIN_INTERVAL_SEC = 60;

/**
 * Claims the right to run the periodic work, at most once per `minIntervalSec` across every
 * instance: one atomic upsert, so two callers in the same minute never both win.
 */
export async function claimTickSlot(minIntervalSec = AUTO_TICK_MIN_INTERVAL_SEC): Promise<boolean> {
  const r = await sql(
    `INSERT INTO poll_state (tms_key_id, last_polled_at) VALUES ($1, now())
     ON CONFLICT (tms_key_id) DO UPDATE SET last_polled_at = now()
     WHERE poll_state.last_polled_at IS NULL OR poll_state.last_polled_at < now() - make_interval(secs => $2)
     RETURNING 1`,
    [SLOT_KEY, minIntervalSec],
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Runs reminders, hand-offs, write resumes and NDR polling if a minute has passed since the last
 * run. Vercel Hobby cron runs once a day, so this is driven by an external nudge (a scheduled
 * GitHub Action) and by traffic: console polls and customer messages. Never throws.
 */
export async function maybeAutoTick(): Promise<TickResult | null> {
  try {
    if (!(await claimTickSlot())) return null;
    return await runTick();
  } catch (e) {
    console.error("[auto-tick] failed", e instanceof Error ? e.message : e);
    return null;
  }
}
