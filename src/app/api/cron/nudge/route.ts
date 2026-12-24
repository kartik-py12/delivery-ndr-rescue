export const maxDuration = 60;
import { connection } from "next/server";
import { maybeAutoTick } from "@/lib/conversation/autotick";
import { json } from "@/lib/ops/http";

/**
 * Public, secret-free nudge for the periodic work (reminders, no-reply hand-off, write resumes,
 * NDR polling). Safe to expose: it runs at most once a minute across all instances, takes no
 * input and returns only counts. The scheduled GitHub Action calls it every few minutes.
 */
export async function GET() {
  await connection();
  const result = await maybeAutoTick();
  return json(result ? { ran: true, ...result } : { ran: false, reason: "ran_within_the_last_minute" });
}
