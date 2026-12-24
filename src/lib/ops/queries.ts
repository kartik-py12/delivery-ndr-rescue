// Ops console reads. Server-side only: it touches the database and unmasked shipment rows,
// and returns only masked customer fields.
import { connection } from "next/server";
import { sql } from "@/lib/db";
import { firstName, maskPhone } from "./format";
import type { QueueFilters } from "./filters";
import type { ChatMessage, ConversationDetail, QueuePage, QueueRow, ShipmentView, TimelineEvent, TmsWriteRow } from "./types";

// A conversation needs a person when the bot handed it off, or a desk agent holds it and it is still open.
export const NEEDS_ATTENTION_SQL = `(c.status = 'handed_off' OR (c.takeover_by IS NOT NULL AND c.status NOT IN ('resolved','closed','opted_out')))`;

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function encodeCursor(ts: string, id: string) {
  return Buffer.from(`${ts}|${id}`).toString("base64url");
}
function decodeCursor(c: string | undefined): { ts: string; id: string } | null {
  if (!c) return null;
  try {
    const [ts, id] = Buffer.from(c, "base64url").toString("utf8").split("|");
    if (!ts || !id || Number.isNaN(Date.parse(ts))) return null;
    return { ts, id };
  } catch {
    return null;
  }
}

function buildWhere(f: QueueFilters, user: string | null, params: unknown[], includeView: boolean): string {
  const where: string[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    where.push(clause.replace("?", `$${params.length}`));
  };
  if (f.status) add("c.status = ?", f.status);
  if (f.reason) add("c.reason_code = ?", f.reason);
  if (f.brand) add("c.brand = ?", f.brand);
  if (f.language) add("c.language = ?", f.language);
  if (f.outcome) {
    if (f.outcome === "none") where.push("c.outcome IS NULL");
    else add("c.outcome = ?", f.outcome);
  }
  if (f.source) add("c.source = ?", f.source);
  if (f.q) {
    params.push(`%${f.q.replace(/[%_\\]/g, "\\$&")}%`);
    const p = `$${params.length}`;
    where.push(`(c.awb ILIKE ${p} OR c.ndr_id ILIKE ${p} OR c.id ILIKE ${p})`);
  }
  if (f.takeover === "taken") where.push("c.takeover_by IS NOT NULL");
  if (f.takeover === "bot") where.push("c.takeover_by IS NULL");
  if (f.takeover === "mine" && user) add("c.takeover_by = ?", user);
  if (includeView && f.view === "attention") where.push(NEEDS_ATTENTION_SQL);
  return where.length ? `WHERE ${where.join(" AND ")}` : "";
}

interface QueueDbRow {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: string | null;
  status: string;
  outcome: string | null;
  source: string;
  customer_name: string | null;
  lm_author: string | null;
  lm_text: string | null;
  lm_at: Date | null;
  last_activity: Date;
  cursor_ts: string;
  started_at: Date;
  takeover_by: string | null;
  handoff_reason: string | null;
  needs_attention: boolean;
}

export async function listConversations(f: QueueFilters, user: string | null = null): Promise<QueuePage> {
  await connection(); // live data: never part of a prerendered shell
  const limit = f.limit ?? 50;
  const params: unknown[] = [];
  const where = buildWhere(f, user, params, true);
  const cursor = decodeCursor(f.cursor);
  let cursorClause = "";
  if (cursor) {
    params.push(cursor.ts, cursor.id);
    cursorClause = `WHERE (last_activity, id) < ($${params.length - 1}::timestamptz, $${params.length})`;
  }
  params.push(limit + 1);
  const { rows } = await sql<QueueDbRow>(
    `WITH base AS (
       SELECT c.id, c.awb, c.brand, c.reason_code, c.language, c.status, c.outcome, c.source,
              c.started_at, c.takeover_by, c.handoff_reason, s.customer_name,
              lm.author AS lm_author, lm.text AS lm_text, lm.created_at AS lm_at,
              GREATEST(c.updated_at, COALESCE(lm.created_at, c.started_at)) AS last_activity,
              ${NEEDS_ATTENTION_SQL} AS needs_attention
         FROM conversations c
         LEFT JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb
         LEFT JOIN LATERAL (
           SELECT author, text, created_at FROM messages m
            WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1
         ) lm ON true
         ${where}
     )
     SELECT *, to_char(last_activity AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
       FROM base ${cursorClause}
      ORDER BY last_activity DESC, id DESC
      LIMIT $${params.length}`,
    params,
  );

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const counts = await countQueue(f, user);
  return {
    rows: page.map(toQueueRow),
    nextCursor: rows.length > limit && last ? encodeCursor(last.cursor_ts, last.id) : null,
    counts,
    generatedAt: new Date().toISOString(),
  };
}

function toQueueRow(r: QueueDbRow): QueueRow {
  return {
    id: r.id,
    awb: r.awb,
    brand: r.brand,
    reason: r.reason_code,
    language: r.language,
    status: r.status,
    outcome: r.outcome,
    source: r.source,
    customerFirstName: firstName(r.customer_name),
    lastMessage: r.lm_text ? { author: r.lm_author ?? "system", text: r.lm_text.slice(0, 280), at: iso(r.lm_at)! } : null,
    lastActivityAt: iso(r.last_activity)!,
    startedAt: iso(r.started_at)!,
    takeoverBy: r.takeover_by,
    handoffReason: r.handoff_reason,
    needsAttention: !!r.needs_attention,
  };
}

export async function countQueue(f: QueueFilters, user: string | null = null): Promise<{ all: number; attention: number }> {
  const params: unknown[] = [];
  const where = buildWhere({ ...f, view: undefined }, user, params, false);
  const { rows } = await sql<{ total: string; attention: string }>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE ${NEEDS_ATTENTION_SQL}) AS attention FROM conversations c ${where}`,
    params,
  );
  return { all: Number(rows[0]?.total ?? 0), attention: Number(rows[0]?.attention ?? 0) };
}

export async function listFilterValues(): Promise<{ brands: string[] }> {
  const { rows } = await sql<{ brand: string }>(`SELECT DISTINCT brand FROM conversations ORDER BY brand`);
  return { brands: rows.map((r) => r.brand) };
}

export async function getConversation(id: string): Promise<ConversationDetail | null> {
  await connection(); // live data: never part of a prerendered shell
  const { rows } = await sql(
    `SELECT c.*, ${NEEDS_ATTENTION_SQL} AS needs_attention FROM conversations c WHERE c.id = $1`,
    [id],
  );
  const c = rows[0];
  if (!c) return null;

  const [ship, msgs, evs, writes, llm] = await Promise.all([
    sql(`SELECT * FROM shipments WHERE tms_key_id = $1 AND awb = $2`, [c.tms_key_id, c.awb]),
    sql(`SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id`, [id]),
    sql(`SELECT * FROM events WHERE tms_key_id = $1 AND awb = $2 ORDER BY created_at, id`, [c.tms_key_id, c.awb]),
    sql(`SELECT * FROM tms_writes WHERE tms_key_id = $1 AND awb = $2 ORDER BY created_at, idempotency_key`, [c.tms_key_id, c.awb]),
    sql(
      `SELECT count(*) AS calls, COALESCE(sum(input_tokens),0) AS i, COALESCE(sum(output_tokens),0) AS o, COALESCE(sum(cost_inr),0) AS cost
         FROM llm_usage WHERE conversation_id = $1`,
      [id],
    ),
  ]);

  const s = ship.rows[0];
  const shipment: ShipmentView | null = s
    ? {
        awb: s.awb,
        ndrId: s.ndr_id,
        brand: s.brand,
        reason: s.reason_code,
        courierRemark: s.courier_remark,
        attemptNo: num(s.attempt_no),
        attemptedAt: iso(s.attempted_at),
        paymentMode: s.payment_mode,
        codAmount: num(s.cod_amount),
        customerFirstName: firstName(s.customer_name),
        maskedPhone: maskPhone(s.phone),
        preferredLanguage: s.preferred_language,
        address: s.address ? (obj(s.address) as ShipmentView["address"]) : null,
        items: Array.isArray(s.items) ? s.items : [],
        tmsStatus: s.tms_status,
      }
    : null;

  const messages: ChatMessage[] = msgs.rows.map((m) => ({
    id: Number(m.id),
    direction: m.direction,
    author: m.author,
    text: m.text,
    language: m.language,
    meta: obj(m.meta),
    createdAt: iso(m.created_at)!,
  }));
  const events: TimelineEvent[] = evs.rows.map((e) => ({
    id: Number(e.id),
    type: e.type,
    conversationId: e.conversation_id,
    payload: obj(e.payload),
    createdAt: iso(e.created_at)!,
  }));
  const tmsWrites: TmsWriteRow[] = writes.rows.map((w) => ({
    idempotencyKey: w.idempotency_key,
    action: w.action,
    payload: obj(w.payload),
    status: w.status,
    attempts: Number(w.attempts ?? 0),
    lastHttpStatus: num(w.last_http_status),
    lastError: w.last_error,
    response: w.response,
    createdAt: iso(w.created_at)!,
    updatedAt: iso(w.updated_at)!,
  }));
  const l = llm.rows[0] ?? {};

  return {
    conversation: {
      id: c.id,
      awb: c.awb,
      ndrId: c.ndr_id,
      brand: c.brand,
      reason: c.reason_code,
      language: c.language,
      status: c.status,
      outcome: c.outcome,
      state: obj(c.state),
      source: c.source,
      takeoverBy: c.takeover_by,
      takeoverAt: iso(c.takeover_at),
      startedAt: iso(c.started_at)!,
      firstReplyAt: iso(c.first_reply_at),
      resolvedAt: iso(c.resolved_at),
      handoffReason: c.handoff_reason,
      reminderDueAt: iso(c.reminder_due_at),
      reminderSentAt: iso(c.reminder_sent_at),
      updatedAt: iso(c.updated_at)!,
      needsAttention: !!c.needs_attention,
    },
    shipment,
    messages,
    events,
    tmsWrites,
    llm: { calls: Number(l.calls ?? 0), inputTokens: Number(l.i ?? 0), outputTokens: Number(l.o ?? 0), costInr: Number(l.cost ?? 0) },
    generatedAt: new Date().toISOString(),
  };
}

/** Customer chat lookup by the secret link token. Returns only what the customer's own page needs. */
export async function getChatByToken(token: string) {
  const { rows } = await sql<{ id: string; brand: string; status: string; language: string | null }>(
    `SELECT id, brand, status, language FROM conversations WHERE channel_token = $1`,
    [token],
  );
  return rows[0] ?? null;
}

export async function getChatMessages(conversationId: string, afterId = 0) {
  const { rows } = await sql<{ id: string; author: string; text: string; created_at: Date }>(
    `SELECT id, author, text, created_at FROM messages WHERE conversation_id = $1 AND id > $2 ORDER BY id`,
    [conversationId, afterId],
  );
  return rows.map((m) => ({ id: Number(m.id), author: m.author, text: m.text, created_at: iso(m.created_at)! }));
}

/** Small public numbers for the landing page; aggregate only, nothing per customer. */
export async function publicStats() {
  await connection(); // live data: never part of a prerendered shell
  const { rows } = await sql<{ contacted: string; rescued: string; resolved: string }>(
    `SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.author = 'bot')) AS contacted,
            count(*) FILTER (WHERE c.outcome IN ('reattempt','address_update','prepaid')) AS rescued,
            count(*) FILTER (WHERE c.outcome IS NOT NULL) AS resolved
       FROM conversations c`,
  );
  const r = rows[0];
  return { contacted: Number(r?.contacted ?? 0), rescued: Number(r?.rescued ?? 0), resolved: Number(r?.resolved ?? 0) };
}
