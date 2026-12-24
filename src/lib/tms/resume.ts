import type { TmsClient } from "./client";
import type { WriteLedger } from "./ledger";
import type { WriteAction } from "./types";

export interface ResumeResult {
  scanned: number;
  succeeded: number;
  failed: number;
  stillUnresolved: number;
  skipped: number;
}

/**
 * Cron tick: finishes writes that a previous request left pending/unknown (deadline ran out,
 * instance died, TMS was down). Each is re-run through TmsClient.write with the original
 * action, so it reuses the same Idempotency-Key and first reads the shipment back: a write that
 * already landed is marked succeeded without being sent again.
 */
export async function resumeUnresolvedWrites(
  ledger: WriteLedger,
  clientFactory: (tenantId: string) => TmsClient | null | Promise<TmsClient | null>,
  opts: { limit?: number; minAgeMs?: number; deadlineMs?: number; now?: () => number } = {},
): Promise<ResumeResult> {
  const now = opts.now ?? Date.now;
  // Rows touched in the last minAgeMs are probably still in flight in another request.
  const rows = await ledger.listUnresolved(opts.limit ?? 20, now() - (opts.minAgeMs ?? 60_000));
  const out: ResumeResult = { scanned: rows.length, succeeded: 0, failed: 0, stillUnresolved: 0, skipped: 0 };
  for (const row of rows) {
    const client = await clientFactory(row.tenantId);
    if (!client) {
      out.skipped++;
      continue;
    }
    const action = { kind: row.kind, payload: row.payload } as WriteAction;
    const res = await client.write(row.awb, action, { deadlineMs: opts.deadlineMs ?? 20_000 });
    if (res.ok) out.succeeded++;
    else if (res.permanent) out.failed++;
    else out.stillUnresolved++;
  }
  return out;
}
