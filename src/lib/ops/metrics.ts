// Pilot metrics for the ops head. Definitions follow docs/discovery.md section 4.
import { connection } from "next/server";
import { sql } from "@/lib/db";
import { RESCUED_OUTCOMES, percentile, ratio } from "./format";
import type { Breakdown, Metrics } from "./types";

export interface MetricsInput {
  from?: Date | null;
  to?: Date | null;
  brand?: string;
  source?: string;
}

export const COST_THRESHOLD_INR = 10; // finance's line per rescued shipment (client brief)
/** Assumed cost of one RTO (return to origin) for a COD shipment: forward + reverse freight and handling. Shown next to every figure that uses it. */
export const RTO_COST_INR = 175;

const RESOLVED_SQL = `(c.outcome IS NOT NULL AND c.status IN ('resolved','closed','opted_out','handed_off'))`;
const RESCUED_SQL = `(c.outcome IN (${RESCUED_OUTCOMES.map((o) => `'${o}'`).join(",")}))`;
const CONTACTED_SQL = `EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.author = 'bot')`;
const DESK_TOUCHED_SQL = `(c.takeover_by IS NOT NULL
  OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.author = 'ops')
  OR EXISTS (SELECT 1 FROM events e WHERE e.conversation_id = c.id AND e.type = 'takeover'))`;
const VOICE_SQL = `(EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.meta->>'channel' = 'voice')
  OR EXISTS (SELECT 1 FROM events e WHERE e.conversation_id = c.id AND e.type = 'voice_call_started'))`;

const FIRST_RESPONSE_BUCKETS: { label: string; max: number }[] = [
  { label: "< 5s", max: 5 },
  { label: "5–15s", max: 15 },
  { label: "15–30s", max: 30 },
  { label: "30s–1m", max: 60 },
  { label: "1–5m", max: 300 },
  { label: "> 5m", max: Infinity },
];

export function bucketize(values: number[], buckets: { label: string; max: number }[]) {
  return buckets.map((b, i) => ({
    label: b.label,
    count: values.filter((s) => s < b.max && (i === 0 || s >= buckets[i - 1].max)).length,
  }));
}

const RESOLVE_BUCKETS: { label: string; max: number }[] = [
  { label: "< 5m", max: 300 },
  { label: "5–15m", max: 900 },
  { label: "15–30m", max: 1800 },
  { label: "30m–1h", max: 3600 },
  { label: "1–2h", max: 7200 },
  { label: "2–6h", max: 21600 },
  { label: "> 6h", max: Infinity },
];

export function messageCostInr(): number {
  const v = Number(process.env.MESSAGE_COST_INR ?? 0);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

export async function metrics(input: MetricsInput = {}): Promise<Metrics> {
  await connection(); // live data: never part of a prerendered shell
  const to = input.to ?? new Date();
  const from = input.from ?? null;
  const params: unknown[] = [to];
  const conds = [`c.started_at <= $1`];
  if (from) {
    params.push(from);
    conds.push(`c.started_at >= $${params.length}`);
  }
  if (input.brand) {
    params.push(input.brand);
    conds.push(`c.brand = $${params.length}`);
  }
  if (input.source) {
    params.push(input.source);
    conds.push(`c.source = $${params.length}`);
  }
  const fc = `SELECT c.* FROM conversations c WHERE ${conds.join(" AND ")}`;
  const scoped = !!(input.brand || input.source);
  // Unscoped views also count TMS calls and LLM usage that no conversation owns (polling, ingestion).
  const timeParams: unknown[] = from ? [to, from] : [to];
  const timeCond = (col: string) => (from ? `${col} <= $1 AND ${col} >= $2` : `${col} <= $1`);

  const [head, durations, firstResponses, byReason, byLanguage, byBrand, outcomes, ndrs, llm, outbound, writes, writesByAction, calls] = await Promise.all([
    sql(
      `WITH fc AS (${fc})
       SELECT count(*) AS conversations,
              count(*) FILTER (WHERE ${CONTACTED_SQL}) AS contacted,
              count(*) FILTER (WHERE c.first_reply_at IS NOT NULL) AS replied,
              count(*) FILTER (WHERE ${RESOLVED_SQL}) AS resolved,
              count(*) FILTER (WHERE ${RESCUED_SQL}) AS rescued,
              count(*) FILTER (WHERE c.outcome = 'rto') AS rto,
              count(*) FILTER (WHERE c.status = 'opted_out' OR c.outcome = 'opt_out') AS opt_outs,
              count(*) FILTER (WHERE c.status = 'handed_off' OR c.handoff_reason IS NOT NULL) AS handoffs,
              count(*) FILTER (WHERE c.status = 'handed_off' OR (c.takeover_by IS NOT NULL AND c.status NOT IN ('resolved','closed','opted_out'))) AS needs_human,
              count(*) FILTER (WHERE c.takeover_by IS NOT NULL) AS takeovers,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM c.first_reply_at - c.started_at))
                FILTER (WHERE c.first_reply_at IS NOT NULL) AS median_first_reply,
              count(*) FILTER (WHERE ${RESOLVED_SQL} AND NOT ${DESK_TOUCHED_SQL} AND c.outcome <> 'no_reply' AND c.status <> 'handed_off') AS auto_resolved,
              count(*) FILTER (WHERE c.status = 'handed_off' OR c.handoff_reason IS NOT NULL OR ${DESK_TOUCHED_SQL}) AS handed_to_human,
              count(*) FILTER (WHERE ${VOICE_SQL}) AS voice
         FROM fc c`,
      params,
    ),
    sql<{ secs: string }>(
      `WITH fc AS (${fc})
       SELECT EXTRACT(EPOCH FROM c.resolved_at - c.started_at) AS secs FROM fc c
        WHERE ${RESOLVED_SQL} AND c.resolved_at IS NOT NULL AND c.resolved_at >= c.started_at`,
      params,
    ),
    // First response: the first bot or desk message after the customer's first message.
    sql<{ secs: string }>(
      `WITH fc AS (${fc})
       SELECT EXTRACT(EPOCH FROM r.created_at - f.created_at) AS secs
         FROM fc c
         JOIN LATERAL (SELECT m.id, m.created_at FROM messages m WHERE m.conversation_id = c.id AND m.author = 'customer' ORDER BY m.id LIMIT 1) f ON true
         JOIN LATERAL (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id AND m.author IN ('bot','ops') AND m.id > f.id ORDER BY m.id LIMIT 1) r ON true`,
      params,
    ),
    breakdown(fc, params, "c.reason_code"),
    breakdown(fc, params, "COALESCE(c.language, 'unknown')"),
    breakdown(fc, params, "c.brand"),
    sql<{ outcome: string; count: string }>(
      `WITH fc AS (${fc}) SELECT COALESCE(c.outcome, 'open') AS outcome, count(*) AS count FROM fc c GROUP BY 1 ORDER BY 2 DESC`,
      params,
    ),
    sql<{ n: string }>(
      `SELECT count(*) AS n FROM shipments s JOIN tms_keys k ON k.id = s.tms_key_id
        WHERE ${timeCond("s.ingested_at")}
          ${input.brand ? `AND s.brand = $${timeParams.length + 1}` : ""}
          ${input.source ? `AND k.source = $${timeParams.length + (input.brand ? 2 : 1)}` : ""}`,
      [...timeParams, ...(input.brand ? [input.brand] : []), ...(input.source ? [input.source] : [])],
    ),
    scoped
      ? sql(
          `WITH fc AS (${fc}) SELECT count(*) AS calls, COALESCE(sum(u.cost_inr),0) AS cost,
                  COALESCE(sum(u.input_tokens),0) AS i, COALESCE(sum(u.output_tokens),0) AS o
             FROM llm_usage u JOIN fc c ON c.id = u.conversation_id`,
          params,
        )
      : sql(
          `SELECT count(*) AS calls, COALESCE(sum(u.cost_inr),0) AS cost,
                  COALESCE(sum(u.input_tokens),0) AS i, COALESCE(sum(u.output_tokens),0) AS o
             FROM llm_usage u WHERE ${timeCond("u.created_at")}`,
          timeParams,
        ),
    sql<{ n: string }>(
      `WITH fc AS (${fc}) SELECT count(*) AS n FROM messages m JOIN fc c ON c.id = m.conversation_id WHERE m.direction = 'out'`,
      params,
    ),
    sql(
      scoped
        ? `WITH fc AS (${fc}) SELECT w.status, count(*) AS n, COALESCE(sum(w.attempts),0) AS attempts,
                  COALESCE(sum(GREATEST(w.attempts - 1, 0)),0) AS retries
             FROM tms_writes w WHERE EXISTS (SELECT 1 FROM fc c WHERE c.tms_key_id = w.tms_key_id AND c.awb = w.awb)
            GROUP BY w.status`
        : `SELECT w.status, count(*) AS n, COALESCE(sum(w.attempts),0) AS attempts,
                  COALESCE(sum(GREATEST(w.attempts - 1, 0)),0) AS retries
             FROM tms_writes w WHERE ${timeCond("w.created_at")} GROUP BY w.status`,
      scoped ? params : timeParams,
    ),
    sql(
      scoped
        ? `WITH fc AS (${fc}) SELECT w.action, w.status, count(*) AS n FROM tms_writes w
            WHERE EXISTS (SELECT 1 FROM fc c WHERE c.tms_key_id = w.tms_key_id AND c.awb = w.awb) GROUP BY 1, 2`
        : `SELECT w.action, w.status, count(*) AS n FROM tms_writes w WHERE ${timeCond("w.created_at")} GROUP BY 1, 2`,
      scoped ? params : timeParams,
    ),
    tmsCallStats(fc, params, scoped, timeParams, timeCond("e.created_at")),
  ]);

  const h = head.rows[0] ?? {};
  const contacted = Number(h.contacted ?? 0);
  const rescued = Number(h.rescued ?? 0);
  const secs = durations.rows.map((r) => Number(r.secs)).filter((n) => Number.isFinite(n));
  const fr = firstResponses.rows.map((r) => Number(r.secs)).filter((n) => Number.isFinite(n) && n >= 0);
  const conversations = Number(h.conversations ?? 0);
  const voice = Number(h.voice ?? 0);
  const autoResolved = Number(h.auto_resolved ?? 0);

  const l = llm.rows[0] ?? {};
  const llmCostInr = Number(l.cost ?? 0);
  const outboundMessages = Number(outbound.rows[0]?.n ?? 0);
  const perMsg = messageCostInr();
  const messagingCostInr = outboundMessages * perMsg;
  const totalCostInr = llmCostInr + messagingCostInr;

  const writeCounts = { succeeded: 0, failed: 0, unknown: 0, pending: 0, total: 0 };
  let totalAttempts = 0;
  let retries = 0;
  for (const r of writes.rows) {
    const n = Number(r.n);
    const key = r.status as keyof typeof writeCounts;
    if (key in writeCounts && key !== "total") writeCounts[key] += n;
    writeCounts.total += n;
    totalAttempts += Number(r.attempts);
    retries += Number(r.retries);
  }
  const actionMap = new Map<string, { action: string; succeeded: number; failed: number; other: number }>();
  for (const r of writesByAction.rows) {
    const a = actionMap.get(r.action) ?? { action: r.action, succeeded: 0, failed: 0, other: 0 };
    const n = Number(r.n);
    if (r.status === "succeeded") a.succeeded += n;
    else if (r.status === "failed") a.failed += n;
    else a.other += n;
    actionMap.set(r.action, a);
  }

  return {
    range: { from: from ? from.toISOString() : null, to: to.toISOString() },
    ndrs: Math.max(Number(ndrs.rows[0]?.n ?? 0), Number(h.conversations ?? 0)),
    conversations: Number(h.conversations ?? 0),
    contacted,
    replied: Number(h.replied ?? 0),
    resolved: Number(h.resolved ?? 0),
    rescued,
    rescuedPct: ratio(rescued, contacted),
    rtoConfirmed: Number(h.rto ?? 0),
    optOuts: Number(h.opt_outs ?? 0),
    handoffs: Number(h.handoffs ?? 0),
    needsHuman: Number(h.needs_human ?? 0),
    takeovers: Number(h.takeovers ?? 0),
    medianResolveSec: percentile(secs, 0.5),
    p90ResolveSec: percentile(secs, 0.9),
    medianFirstReplySec: h.median_first_reply === null || h.median_first_reply === undefined ? null : Number(h.median_first_reply),
    medianFirstResponseSec: percentile(fr, 0.5),
    p90FirstResponseSec: percentile(fr, 0.9),
    firstResponseBuckets: bucketize(fr, FIRST_RESPONSE_BUCKETS),
    autoResolved,
    autoResolvedPct: ratio(autoResolved, contacted),
    handedToHuman: Number(h.handed_to_human ?? 0),
    escalatedVoice: voice,
    channels: { chat: Math.max(conversations - voice, 0), voice },
    rtoAvoidedInr: rescued * RTO_COST_INR,
    rtoCostAssumptionInr: RTO_COST_INR,
    resolveBuckets: bucketize(secs, RESOLVE_BUCKETS),
    byReason,
    byLanguage,
    byBrand,
    outcomes: outcomes.rows.map((r) => ({ outcome: r.outcome, count: Number(r.count) })),
    cost: {
      llmCostInr,
      llmCalls: Number(l.calls ?? 0),
      inputTokens: Number(l.i ?? 0),
      outputTokens: Number(l.o ?? 0),
      outboundMessages,
      messageCostInr: perMsg,
      messagingCostInr,
      totalCostInr,
      costPerRescueInr: rescued > 0 ? totalCostInr / rescued : null,
      thresholdInr: COST_THRESHOLD_INR,
    },
    tms: {
      writes: writeCounts,
      totalAttempts,
      retries,
      ...calls,
      byAction: [...actionMap.values()].sort((a, b) => b.succeeded + b.failed + b.other - (a.succeeded + a.failed + a.other)),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function breakdown(fc: string, params: unknown[], keyExpr: string): Promise<Breakdown[]> {
  const { rows } = await sql(
    `WITH fc AS (${fc})
     SELECT ${keyExpr} AS key, count(*) AS total,
            count(*) FILTER (WHERE ${CONTACTED_SQL}) AS contacted,
            count(*) FILTER (WHERE ${RESOLVED_SQL}) AS resolved,
            count(*) FILTER (WHERE ${RESCUED_SQL}) AS rescued
       FROM fc c GROUP BY 1 ORDER BY 2 DESC`,
    params,
  );
  return rows.map((r) => {
    const contacted = Number(r.contacted);
    const rescued = Number(r.rescued);
    return { key: String(r.key), total: Number(r.total), contacted, resolved: Number(r.resolved), rescued, rescuedPct: ratio(rescued, contacted) };
  });
}

// tms_call payloads come from the TMS client; read both snake_case and camelCase so a naming change doesn't zero the panel.
const HTTP = `COALESCE(NULLIF(e.payload->>'http_status',''), NULLIF(e.payload->>'httpStatus',''), NULLIF(e.payload->>'status',''))`;
const HTTP_INT = `(CASE WHEN ${HTTP} ~ '^[0-9]{3}$' THEN (${HTTP})::int END)`;
const TRUE = (k: string, k2: string) => `(COALESCE(e.payload->>'${k}', e.payload->>'${k2}') = 'true')`;
// The call and the write result both carry the flags; count each write (Idempotency-Key) once.
const KEY = `COALESCE(e.payload->>'idempotency_key', e.payload->>'idempotencyKey', e.id::text)`;
const DEDUP_TYPES = `('tms_write_deduped','duplicate_prevented','tms_duplicate_prevented','write_deduped')`;

async function tmsCallStats(fc: string, params: unknown[], scoped: boolean, timeParams: unknown[], timeCond: string) {
  const query = `${scoped ? `WITH fc AS (${fc}), ` : "WITH "}ev AS (${
    scoped
      ? `SELECT e.* FROM events e WHERE EXISTS (SELECT 1 FROM fc c WHERE c.tms_key_id = e.tms_key_id AND c.awb = e.awb)`
      : `SELECT e.* FROM events e WHERE ${timeCond}`
  })
  SELECT count(*) FILTER (WHERE e.type = 'tms_call') AS calls,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} BETWEEN 200 AND 299) AS ok,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} = 429) AS c429,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} >= 500) AS c5xx,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} BETWEEN 400 AND 499 AND ${HTTP_INT} <> 429) AS c4xx,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} IS NULL) AS cnet,
         count(DISTINCT ${KEY}) FILTER (WHERE ${TRUE("replayed", "replayed")}) AS replayed,
         count(DISTINCT ${KEY}) FILTER (WHERE ${TRUE("verified_by_read", "verifiedByRead")}) AS verified,
         count(DISTINCT ${KEY}) FILTER (WHERE e.type IN ${DEDUP_TYPES} OR ${TRUE("replayed", "replayed")} OR ${TRUE("deduped", "deduped")}) AS dedup,
         count(*) FILTER (WHERE e.type = 'tms_call' AND ${HTTP_INT} IS NULL AND COALESCE(e.payload->>'error_code', e.payload->>'error', '') ~* 'timeout') AS timeouts,
         count(DISTINCT ${KEY}) FILTER (WHERE e.type = 'tms_call' AND COALESCE(e.payload->>'method','') <> 'GET' AND (${HTTP_INT} >= 500 OR ${HTTP_INT} IS NULL)) AS ambiguous
    FROM ev e`;
  const res = await sql(query, scoped ? params : timeParams);
  const r = res.rows[0] ?? {};
  return {
    calls: Number(r.calls ?? 0),
    callsOk: Number(r.ok ?? 0),
    calls429: Number(r.c429 ?? 0),
    calls5xx: Number(r.c5xx ?? 0),
    calls4xx: Number(r.c4xx ?? 0),
    callsNetwork: Number(r.cnet ?? 0),
    replayed: Number(r.replayed ?? 0),
    verifiedByRead: Number(r.verified ?? 0),
    duplicatesPrevented: Number(r.dedup ?? 0),
    timeouts: Number(r.timeouts ?? 0),
    ambiguousWrites: Number(r.ambiguous ?? 0),
    doubleReattempts: await doubleReattempts(fc, params, scoped, timeParams, timeCond),
  };
}

/** The "never double-book" proof: shipments with two or more successful re-attempt writes. */
async function doubleReattempts(fc: string, params: unknown[], scoped: boolean, timeParams: unknown[], timeCond: string): Promise<number> {
  const cond = timeCond.replaceAll("e.created_at", "w.created_at");
  const query = scoped
    ? `WITH fc AS (${fc}) SELECT count(*) AS n FROM (
         SELECT w.tms_key_id, w.awb FROM tms_writes w
          WHERE w.action = 'reattempt' AND w.status = 'succeeded'
            AND EXISTS (SELECT 1 FROM fc c WHERE c.tms_key_id = w.tms_key_id AND c.awb = w.awb)
          GROUP BY 1, 2 HAVING count(*) > 1) d`
    : `SELECT count(*) AS n FROM (
         SELECT w.tms_key_id, w.awb FROM tms_writes w
          WHERE w.action = 'reattempt' AND w.status = 'succeeded' AND ${cond}
          GROUP BY 1, 2 HAVING count(*) > 1) d`;
  const res = await sql<{ n: string }>(query, scoped ? params : timeParams);
  return Number(res.rows[0]?.n ?? 0);
}
