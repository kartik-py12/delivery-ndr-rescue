// The conversation service ties the agent engine, the TMS client and Postgres together.
// Every entry point (eval hooks, customer chat, ops console, cron tick) goes through here, so the
// eval API exercises exactly the code path a real customer would.

import { sql, withAdvisoryLock } from "@/lib/db";
import { decrypt, encrypt, phoneHash, randomToken } from "@/lib/crypto";
import { resolveBrandConfig, type BrandConfig } from "@/lib/brands/config";
import {
  createSarvamUnderstander,
  openQuestionText,
  noReplyHandoff,
  reminder,
  startConversation as engineStart,
  type AgentContext,
  type AgentPorts,
  type AgentState,
  type Decision,
  type Outcome,
  type PendingAction,
  type ReasonCode,
} from "@/lib/agent";
import { createSarvamComposer } from "@/lib/agent/compose";
import { handleTurn } from "@/lib/agent/turn";
import { conductorModel, createSarvamConverser } from "@/lib/agent/conductor/converse";
import type { Converser, EngineKind, HistoryLine } from "@/lib/agent/conductor/contract";
import { maskPii } from "@/lib/pii/mask";
import { suggestPincodes } from "@/lib/geo";
import { escalateToVoice } from "@/lib/voice/escalate";
import {
  createTmsClient,
  defaultLedger,
  pollOpenNdrs,
  resumeUnresolvedWrites,
  tenantIdFromKey,
  SANDBOX_BASE_URL,
  TmsClient,
  TmsError,
  type NdrEvent,
  type TmsEvent,
  type WriteAction,
} from "@/lib/tms";

export type Source = "eval" | "live" | "demo";

export interface StartResult {
  conversationId: string;
  channelToken: string;
  messages: { text: string }[];
}

export class ServiceError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

// ------------------------------------------------------------------ helpers

type EventRow = { type: string; payload: Record<string, unknown>; at?: Date };

/** Collects timeline events during one request and writes them in order at the end. */
class Timeline {
  rows: EventRow[] = [];
  add(type: string, payload: Record<string, unknown> = {}) {
    this.rows.push({ type, payload, at: new Date() });
  }
  onTms = (e: TmsEvent) => {
    if (e.type === "tms_call") {
      this.add("tms_call", {
        method: e.method,
        path: e.path,
        http_status: typeof e.status === "number" ? e.status : null,
        error_code: typeof e.status === "number" ? undefined : e.status,
        attempt: e.attempt,
        latency_ms: e.ms,
        idempotency_key: e.idempotencyKey,
        replayed: e.replayed,
        verified_by_read: e.verifiedByRead,
        note: e.note,
      });
    } else {
      const type =
        e.result === "succeeded" ? "tms_write" : e.result === "cached" ? "tms_write_deduped" : e.result === "unknown" ? "tms_write_unknown" : "tms_write_failed";
      this.add(type, {
        action: e.action,
        idempotency_key: e.idempotencyKey,
        result: e.result,
        code: e.code,
        attempts: e.attempts,
        replayed: e.replayed,
        verified_by_read: e.verifiedByRead,
      });
    }
  };
  async flush(tmsKeyId: string, awb: string, conversationId: string | null) {
    if (!this.rows.length) return;
    const values: unknown[] = [];
    const tuples = this.rows.map((r, i) => {
      values.push(tmsKeyId, awb, conversationId, r.type, JSON.stringify(r.payload), r.at ?? new Date());
      const b = i * 6;
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5}::jsonb,$${b + 6})`;
    });
    await sql(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload, created_at) VALUES ${tuples.join(",")}`, values);
    this.rows = [];
  }
}

function previewMasked(text: string, known: { names?: string[]; phone?: string | null; addressLines?: string[] }) {
  const masked = maskPii(text, { names: known.names, phone: known.phone ?? undefined, addressLines: known.addressLines }).masked;
  return masked.length > 160 ? `${masked.slice(0, 157)}…` : masked;
}

async function upsertTmsKey(apiKey: string, source: Source): Promise<string> {
  const id = tenantIdFromKey(apiKey);
  await sql(
    `INSERT INTO tms_keys (id, key_enc, source) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, encrypt(apiKey), source],
  );
  return id;
}

async function apiKeyFor(tmsKeyId: string): Promise<string> {
  const { rows } = await sql<{ key_enc: string }>(`SELECT key_enc FROM tms_keys WHERE id = $1`, [tmsKeyId]);
  if (!rows[0]) throw new ServiceError(404, "unknown_tenant", "Unknown TMS tenant");
  return decrypt(rows[0].key_enc);
}

export async function loadBrandConfig(brand: string): Promise<BrandConfig> {
  const { rows } = await sql<{ config: Partial<BrandConfig> }>(`SELECT config FROM brand_configs WHERE brand = $1`, [brand]);
  return resolveBrandConfig(brand, rows[0]?.config ?? null);
}

interface ShipmentRow {
  awb: string;
  tms_key_id: string;
  ndr_id: string;
  brand: string;
  reason_code: string;
  courier_remark: string | null;
  cod_amount: string | number | null;
  customer_name: string | null;
  phone: string | null;
  phone_hash: string | null;
  preferred_language: string | null;
  address: { line1: string; city: string; pincode: string; landmark?: string | null } | null;
  items: { name: string; qty: number }[] | null;
}

async function upsertShipment(tmsKeyId: string, n: NdrEvent): Promise<void> {
  await upsertShipments(tmsKeyId, [n]);
}

/**
 * Upserts many NDRs in one round trip (the poller sees up to 50 a page) and skips rows whose raw
 * NDR is unchanged, so a quiet feed costs one query instead of one write per shipment.
 */
async function upsertShipments(tmsKeyId: string, ndrs: NdrEvent[]): Promise<void> {
  if (!ndrs.length) return;
  const rows = ndrs.map((n) => ({
    awb: n.awb,
    ndr_id: n.ndr_id,
    brand: n.brand,
    reason_code: n.reason_code,
    courier_remark: n.courier_remark,
    attempt_no: n.attempt_no,
    attempted_at: n.attempted_at,
    payment_mode: n.payment_mode,
    cod_amount: n.cod_amount,
    customer_name: n.customer?.name ?? null,
    phone: n.customer?.phone ?? null,
    phone_hash: n.customer?.phone ? phoneHash(n.customer.phone) : null,
    preferred_language: n.customer?.preferred_language ?? null,
    address: n.address ?? null,
    items: n.items ?? [],
    tms_status: n.status ?? "open",
    // Raw NDR is kept for the desk; the model and the logs only ever get masked text.
    raw: n,
  }));
  await sql(
    `INSERT INTO shipments (awb, tms_key_id, ndr_id, brand, reason_code, courier_remark, attempt_no, attempted_at,
       payment_mode, cod_amount, customer_name, phone, phone_hash, preferred_language, address, items, tms_status, raw)
     SELECT r.awb, $1, r.ndr_id, r.brand, r.reason_code, r.courier_remark, r.attempt_no, r.attempted_at,
       r.payment_mode, r.cod_amount, r.customer_name, r.phone, r.phone_hash, r.preferred_language, r.address, r.items, r.tms_status, r.raw
     FROM jsonb_to_recordset($2::jsonb) AS r(awb text, ndr_id text, brand text, reason_code text, courier_remark text,
       attempt_no int, attempted_at timestamptz, payment_mode text, cod_amount numeric, customer_name text, phone text,
       phone_hash text, preferred_language text, address jsonb, items jsonb, tms_status text, raw jsonb)
     ON CONFLICT (tms_key_id, awb) DO UPDATE SET
       ndr_id = EXCLUDED.ndr_id, reason_code = EXCLUDED.reason_code, courier_remark = EXCLUDED.courier_remark,
       attempt_no = EXCLUDED.attempt_no, attempted_at = EXCLUDED.attempted_at, tms_status = EXCLUDED.tms_status,
       raw = EXCLUDED.raw, updated_at = now()
     WHERE shipments.raw IS DISTINCT FROM EXCLUDED.raw`,
    [tmsKeyId, JSON.stringify(rows)],
  );
}

function contextFor(sh: ShipmentRow, brandConfig: BrandConfig, now = new Date(), channel: AgentContext["channel"] = "chat"): AgentContext {
  const first = (sh.customer_name ?? "").trim().split(/\s+/)[0] ?? "";
  const item = sh.items?.[0]?.name ?? "order";
  return {
    awb: sh.awb,
    brand: sh.brand,
    brandConfig,
    reason: sh.reason_code as ReasonCode,
    courierRemark: sh.courier_remark ?? "",
    codAmount: Number(sh.cod_amount ?? 0),
    itemName: item,
    customerFirstName: first,
    currentAddress: {
      line1: sh.address?.line1 ?? "",
      city: sh.address?.city ?? "",
      pincode: sh.address?.pincode ?? "",
    },
    preferredLanguage: sh.preferred_language,
    now,
    channel,
  };
}

function toWriteAction(a: PendingAction): WriteAction {
  switch (a.type) {
    case "reattempt":
      return { kind: "reattempt", payload: { date: a.date, slot: a.slot, note: "Customer confirmed on chat" } };
    case "address_update":
      return {
        kind: "address",
        payload: { line1: a.line1, ...(a.landmark ? { landmark: a.landmark } : {}), city: a.city, pincode: a.pincode },
      };
    case "prepaid":
      return { kind: "payment_mode", payload: { mode: "prepaid" } };
    case "rto":
      return { kind: "rto", payload: { reason: a.reason } };
  }
}

const FINAL_OUTCOMES = new Set<Outcome>(["reattempt", "address_update", "prepaid", "rto", "opt_out", "close_politely", "no_reply", "handed_off"]);

function statusFor(state: AgentState): string {
  switch (state.phase) {
    case "awaiting_confirmation":
      return "awaiting_confirmation";
    case "done":
      return "resolved";
    case "handed_off":
      return "handed_off";
    case "opted_out":
      return "opted_out";
    case "closed":
      return "closed";
    default:
      return "active";
  }
}

function waitingOnCustomer(state: AgentState): boolean {
  return state.phase === "awaiting_reply" || state.phase === "collecting" || state.phase === "awaiting_confirmation";
}

/** Per-conversation lock: concurrent messages for one conversation are processed one by one. */
function withConversationLock<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
  return withAdvisoryLock(`conv:${conversationId}`, fn, 55_000);
}

function llmUnderstander(conversationId: string) {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey || process.env.LLM_MODE === "off") return undefined;
  return createSarvamUnderstander({
    apiKey,
    model: process.env.LLM_MODEL || undefined,
    onUsage: (u) => {
      void sql(
        `INSERT INTO llm_usage (conversation_id, model, purpose, input_tokens, output_tokens, cost_inr, latency_ms)
         VALUES ($1,$2,'understand',$3,$4,$5,$6)`,
        [conversationId, u.model, u.inputTokens, u.outputTokens, u.costInr, Math.round(u.latencyMs)],
      ).catch(() => {});
    },
  });
}

/** Model-written replies (REPLY_MODE=template turns them off; the vetted templates go out as they are). */
function llmComposer(conversationId: string) {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey || process.env.LLM_MODE === "off" || process.env.REPLY_MODE === "template") return undefined;
  return createSarvamComposer({
    apiKey,
    model: process.env.LLM_MODEL || undefined,
    onUsage: (u) => {
      void sql(
        `INSERT INTO llm_usage (conversation_id, model, purpose, input_tokens, output_tokens, cost_inr, latency_ms)
         VALUES ($1,$2,'compose',$3,$4,$5,$6)`,
        [conversationId, u.model, u.inputTokens, u.outputTokens, u.costInr, Math.round(u.latencyMs)],
      ).catch(() => {});
    },
  });
}

let converserFactoryForTests: ((conversationId: string) => Converser | undefined) | null = null;

/** Test seam: the model call the conductor gets (no key and no network in tests). null restores the default. */
export function setConverserFactoryForTests(f: ((conversationId: string) => Converser | undefined) | null): void {
  converserFactoryForTests = f;
}

/** The conductor's model call (needs SARVAM_API_KEY; LLM_MODE=off turns it off): usage logged as 'converse'. */
function llmConverser(conversationId: string): Converser | undefined {
  if (converserFactoryForTests) return converserFactoryForTests(conversationId);
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey || process.env.LLM_MODE === "off") return undefined;
  return createSarvamConverser({
    apiKey,
    model: conductorModel(),
    onUsage: (u) => {
      void sql(
        `INSERT INTO llm_usage (conversation_id, model, purpose, input_tokens, output_tokens, cost_inr, latency_ms)
         VALUES ($1,$2,'converse',$3,$4,$5,$6)`,
        [conversationId, u.model, u.inputTokens, u.outputTokens, u.costInr, Math.round(u.latencyMs)],
      ).catch(() => {});
    },
  });
}

/**
 * Which brain runs a new conversation: an explicit choice (demo, eval) wins, else env AGENT_ENGINE
 * ("conductor" | "rules"), default rules. Stored in the state at the start and never switched.
 */
export function resolveEngine(choice?: string | null): EngineKind {
  if (choice === "conductor" || choice === "rules") return choice;
  // The conductor leads by default since 26 Dec (Kartik's calls on the rules engine looped and
  // contradicted itself). AGENT_ENGINE=rules switches new conversations back without a deploy.
  return process.env.AGENT_ENGINE === "rules" ? "rules" : "conductor";
}

/** How many earlier messages the conductor's model gets (the prompt carries the facts). */
const HISTORY_LIMIT = 30;

/** The conversation so far, oldest first, both directions (customer, bot, desk). */
async function loadHistory(conversationId: string): Promise<HistoryLine[]> {
  const { rows } = await sql<{ direction: string; text: string }>(
    `SELECT direction, text FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT ${HISTORY_LIMIT}`,
    [conversationId],
  );
  return rows.reverse().map((r) => ({ from: r.direction === "in" ? "customer" : "agent", text: r.text }));
}

function buildPorts(client: TmsClient, sh: ShipmentRow, conversationId: string, tl: Timeline, writeDeadlineMs: number, engine: EngineKind = "rules"): AgentPorts {
  return {
    async checkPincode(pin) {
      try {
        const r = await client.checkPincode(pin);
        tl.add("pincode_checked", { pincode: pin, valid: r.valid, serviceable: r.serviceable });
        return { valid: !!r.valid, serviceable: !!r.serviceable };
      } catch {
        tl.add("pincode_check_failed", { pincode: pin });
        return null;
      }
    },
    async execute(action) {
      const res = await client.write(sh.awb, toWriteAction(action), { deadlineMs: writeDeadlineMs });
      if (res.ok) return { ok: true, paymentLink: res.shipment?.payment_link ?? null };
      return { ok: false, permanent: res.permanent, code: res.code };
    },
    async optOut() {
      if (sh.phone_hash) {
        await sql(`INSERT INTO opt_outs (phone_hash, awb, tms_key_id) VALUES ($1,$2,$3) ON CONFLICT (phone_hash) DO NOTHING`, [
          sh.phone_hash,
          sh.awb,
          sh.tms_key_id,
        ]);
      }
      // Our own opt-out list is the guarantee; the TMS call is best effort and retried by the ledger.
      const res = await client.write(sh.awb, { kind: "opt_out", payload: {} }, { deadlineMs: writeDeadlineMs });
      if (sh.phone_hash) await closeSiblingConversations(sh.tms_key_id, sh.phone_hash, conversationId, client, writeDeadlineMs);
      return { ok: res.ok || !res.permanent };
    },
    understand: llmUnderstander(conversationId),
    compose: llmComposer(conversationId),
    ...(engine === "conductor" ? { converse: llmConverser(conversationId) } : {}),
    suggestPincodes(text, ctx) {
      const s = suggestPincodes(text, { city: ctx.city });
      // A far-away match is more likely a collision with an everyday word than the customer's area.
      if (!s || s.relationToCurrent === "other_state") return null;
      return { place: s.place, candidates: s.candidates.slice(0, 3) };
    },
  };
}

/**
 * STOP is about the person, not the order: the same phone's other open conversations close too
 * (no reminder, no desk message), and each order's opt-out goes to the TMS, best effort.
 */
async function closeSiblingConversations(
  tmsKeyId: string,
  phoneHash: string,
  exceptId: string,
  client: ReturnType<typeof createTmsClient>,
  writeDeadlineMs: number,
): Promise<void> {
  const closed = await sql<{ id: string; awb: string }>(
    `UPDATE conversations c SET status = 'opted_out', outcome = 'opt_out', reminder_due_at = NULL,
       state = jsonb_set(jsonb_set(c.state, '{phase}', '"opted_out"'), '{outcome}', '"opt_out"'),
       takeover_by = NULL, resolved_at = COALESCE(c.resolved_at, now()), updated_at = now()
     FROM shipments s
     WHERE s.tms_key_id = c.tms_key_id AND s.awb = c.awb AND s.phone_hash = $1 AND c.id <> $2
       AND c.status IN ('active', 'awaiting_confirmation', 'handed_off')
     RETURNING c.id, c.awb`,
    [phoneHash, exceptId],
  );
  for (const row of closed.rows.slice(0, 5)) {
    const tl = new Timeline();
    tl.add("opt_out", { via: "same_phone_other_order" });
    await tl.flush(tmsKeyId, row.awb, row.id);
    await client.write(row.awb, { kind: "opt_out", payload: {} }, { deadlineMs: writeDeadlineMs }).catch(() => null);
  }
}

async function loadConversation(id: string) {
  const { rows } = await sql<{
    id: string;
    tms_key_id: string;
    awb: string;
    status: string;
    state: AgentState;
    takeover_by: string | null;
    first_reply_at: Date | null;
    channel_token: string;
    brand: string;
  }>(`SELECT id, tms_key_id, awb, status, state, takeover_by, first_reply_at, channel_token, brand FROM conversations WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function loadShipment(tmsKeyId: string, awb: string): Promise<ShipmentRow> {
  const { rows } = await sql<ShipmentRow>(`SELECT * FROM shipments WHERE tms_key_id = $1 AND awb = $2`, [tmsKeyId, awb]);
  if (!rows[0]) throw new ServiceError(404, "unknown_shipment", "Unknown shipment");
  return rows[0];
}

async function insertMessages(conversationId: string, author: "bot" | "ops" | "system", texts: string[], lang: string | null, meta: Record<string, unknown> = {}) {
  for (const text of texts) {
    await sql(`INSERT INTO messages (conversation_id, direction, author, text, language, meta) VALUES ($1,'out',$2,$3,$4,$5::jsonb)`, [
      conversationId,
      author,
      text,
      lang,
      JSON.stringify(meta),
    ]);
  }
}

function recordDecisions(tl: Timeline, decisions: Decision[]) {
  for (const d of decisions) tl.add("decision", { kind: d.type, ...d.detail });
}

async function persistTurn(
  conv: { id: string },
  state: AgentState,
  brand: BrandConfig,
  opts: { outcome?: Outcome; handoff?: { reason: string }; inbound?: boolean; outbound?: boolean },
) {
  const status = statusFor(state);
  const outcome = state.outcome ?? opts.outcome ?? null;
  const resolved = FINAL_OUTCOMES.has(outcome as Outcome) && status !== "active" && status !== "awaiting_confirmation";
  const reminderDue = waitingOnCustomer(state) && !state.reminderSent ? new Date(Date.now() + brand.reminderAfterMinutes * 60_000) : null;
  await sql(
    `UPDATE conversations SET
       state = $2::jsonb, status = $3, outcome = COALESCE($4, outcome), language = $5,
       handoff_reason = COALESCE($6, handoff_reason),
       resolved_at = CASE WHEN $7 AND resolved_at IS NULL THEN now() ELSE resolved_at END,
       first_reply_at = CASE WHEN $8 AND first_reply_at IS NULL THEN now() ELSE first_reply_at END,
       last_inbound_at = CASE WHEN $8 THEN now() ELSE last_inbound_at END,
       last_outbound_at = CASE WHEN $9 THEN now() ELSE last_outbound_at END,
       reminder_due_at = CASE WHEN reminder_sent_at IS NULL THEN $10 ELSE reminder_due_at END,
       updated_at = now()
     WHERE id = $1`,
    [conv.id, JSON.stringify(state), status, outcome, state.lang, opts.handoff?.reason ?? state.handoffReason ?? null, resolved, !!opts.inbound, !!opts.outbound, reminderDue],
  );
}

// ------------------------------------------------------------------ public API

/**
 * Starts (or returns) the conversation for one shipment's NDR, reading the NDR from the TMS with
 * the given key. Idempotent per (tenant, NDR): calling it twice returns the same conversation.
 */
export async function startConversation(input: {
  awb: string;
  tmsApiKey: string;
  source: Source;
  ndr?: NdrEvent;
  engine?: EngineKind;
  /** Judge mode on a feed NDR: the visitor's name and language replace the stored customer's. */
  demoCustomer?: { name: string; language: string };
}): Promise<StartResult> {
  const tmsKeyId = await upsertTmsKey(input.tmsApiKey, input.source);
  const tl = new Timeline();
  const client = createTmsClient(input.tmsApiKey, { onEvent: tl.onTms });

  let ndr = input.ndr ?? null;
  if (!ndr) {
    try {
      ndr = await client.getNdrByAwb(input.awb);
    } catch (e) {
      await tl.flush(tmsKeyId, input.awb, null);
      if (e instanceof TmsError && e.status === 401) throw new ServiceError(401, "tms_unauthorized", "The TMS rejected the API key");
      throw new ServiceError(502, "tms_unavailable", "Could not read the NDR from the TMS");
    }
  }
  if (!ndr) {
    await tl.flush(tmsKeyId, input.awb, null);
    throw new ServiceError(404, "ndr_not_found", "No NDR found for this AWB");
  }
  await upsertShipment(tmsKeyId, ndr);
  if (input.demoCustomer) {
    // The upsert keeps the stored name and language of a shipment the poller already saw.
    await sql(`UPDATE shipments SET customer_name = $3, preferred_language = $4, updated_at = now() WHERE tms_key_id = $1 AND awb = $2`, [
      tmsKeyId,
      ndr.awb,
      input.demoCustomer.name,
      input.demoCustomer.language,
    ]);
  }

  return withConversationLock(`ndr:${tmsKeyId}:${ndr.ndr_id}`, async () => {
    const existing = await sql<{ id: string; channel_token: string }>(
      `SELECT id, channel_token FROM conversations WHERE tms_key_id = $1 AND ndr_id = $2`,
      [tmsKeyId, ndr.ndr_id],
    );
    if (existing.rows[0]) {
      const msgs = await sql<{ text: string }>(
        `SELECT text FROM messages WHERE conversation_id = $1 AND direction = 'out' ORDER BY id`,
        [existing.rows[0].id],
      );
      await tl.flush(tmsKeyId, ndr.awb, existing.rows[0].id);
      return { conversationId: existing.rows[0].id, channelToken: existing.rows[0].channel_token, messages: msgs.rows.map((m) => ({ text: m.text })) };
    }

    const sh = await loadShipment(tmsKeyId, ndr.awb);
    const brand = await loadBrandConfig(sh.brand);
    const id = `cv_${randomToken(9)}`;
    const token = randomToken(18);
    tl.add("ndr_received", { ndr_id: ndr.ndr_id, reason: ndr.reason_code, attempt_no: ndr.attempt_no, attempted_at: ndr.attempted_at, source: input.source });

    // STOP is permanent across shipments: an opted-out phone is never messaged again.
    const optedOut = sh.phone_hash
      ? (await sql(`SELECT 1 FROM opt_outs WHERE phone_hash = $1`, [sh.phone_hash])).rowCount
      : 0;

    const ctx = contextFor(sh, brand);
    const started = engineStart(ctx);
    // The opening is the same for both brains (it carries the automated + transcribed notice).
    let state: AgentState = { ...started.state, engine: resolveEngine(input.engine) };
    let replies = started.replies;
    if (optedOut) {
      state = { ...state, phase: "opted_out", outcome: "opt_out" };
      replies = [];
      tl.add("suppressed_opted_out", {});
    }

    // Several open NDRs on one phone: each conversation is pinned to one AWB and its opening names
    // the item and brand, so an answer can never be applied to the wrong order.
    if (sh.phone_hash) {
      const others = await sql(
        `SELECT c.awb FROM conversations c JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb
         WHERE s.phone_hash = $1 AND c.status IN ('active','awaiting_confirmation') AND c.awb <> $2`,
        [sh.phone_hash, sh.awb],
      );
      if (others.rowCount) tl.add("multi_order_detected", { other_open: others.rowCount });
    }

    await sql(
      `INSERT INTO conversations (id, tms_key_id, awb, ndr_id, brand, reason_code, language, status, outcome, state, source, channel_token, reminder_due_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)`,
      [
        id,
        tmsKeyId,
        sh.awb,
        sh.ndr_id,
        sh.brand,
        sh.reason_code,
        state.lang,
        statusFor(state),
        state.outcome ?? null,
        JSON.stringify(state),
        input.source,
        token,
        optedOut ? null : new Date(Date.now() + brand.reminderAfterMinutes * 60_000),
      ],
    );
    tl.add("conversation_started", { language: state.lang, channel: "web_chat", engine: state.engine });
    recordDecisions(tl, started.decisions);
    await insertMessages(id, "bot", replies, state.lang);
    for (const r of replies) tl.add("message_out", { author: "bot", preview: r.slice(0, 160) });
    if (replies.length) await sql(`UPDATE conversations SET last_outbound_at = now() WHERE id = $1`, [id]);
    await tl.flush(tmsKeyId, sh.awb, id);
    return { conversationId: id, channelToken: token, messages: replies.map((text) => ({ text })) };
  });
}

/**
 * Delivers one customer message and resolves after the agent has finished acting on it,
 * including any TMS write-back. Returns only the replies to this message.
 */
export async function handleInbound(
  conversationId: string,
  text: string,
  opts: { writeDeadlineMs?: number; channel?: "chat" | "voice" | "eval" } = {},
): Promise<{ messages: { text: string }[] }> {
  const trimmed = (text ?? "").slice(0, 2000);
  return withConversationLock(conversationId, async () => {
    const conv = await loadConversation(conversationId);
    if (!conv) throw new ServiceError(404, "conversation_not_found", "No such conversation");
    const sh = await loadShipment(conv.tms_key_id, conv.awb);
    const known = { names: [sh.customer_name ?? ""].filter(Boolean), phone: sh.phone, addressLines: [sh.address?.line1 ?? ""].filter(Boolean) };
    const tl = new Timeline();
    const engine: EngineKind = conv.state?.engine === "conductor" ? "conductor" : "rules";
    // Read before this message is stored: the conductor's history ends with the previous message.
    const history = engine === "conductor" ? await loadHistory(conv.id) : undefined;

    await sql(`INSERT INTO messages (conversation_id, direction, author, text, language, meta) VALUES ($1,'in','customer',$2,$3,$4::jsonb)`, [
      conv.id,
      trimmed,
      null,
      JSON.stringify({ channel: opts.channel ?? "chat" }),
    ]);
    tl.add("message_in", { preview: previewMasked(trimmed, known), channel: opts.channel ?? "chat" });

    // A human from the desk is in charge: the bot stays silent until the conversation is handed back.
    if (conv.takeover_by) {
      await sql(
        `UPDATE conversations SET last_inbound_at = now(), first_reply_at = COALESCE(first_reply_at, now()), updated_at = now() WHERE id = $1`,
        [conv.id],
      );
      tl.add("bot_paused", { takeover_by: conv.takeover_by });
      await tl.flush(conv.tms_key_id, conv.awb, conv.id);
      return { messages: [] };
    }

    const brand = await loadBrandConfig(sh.brand);
    const apiKey = await apiKeyFor(conv.tms_key_id);
    const client = createTmsClient(apiKey, { onEvent: tl.onTms });
    const ports = buildPorts(client, sh, conv.id, tl, opts.writeDeadlineMs ?? 40_000, engine);
    const started = Date.now();
    const ctx = contextFor(sh, brand, new Date(), opts.channel === "voice" ? "voice" : "chat");
    if (history) ctx.history = history;
    const result = await handleTurn(ctx, conv.state, trimmed, ports);
    recordDecisions(tl, result.decisions);
    if (result.handoff) tl.add("handoff", { reason: result.handoff.reason });
    if (result.state.phase === "done" && conv.state.phase !== "done") tl.add("resolved", { outcome: result.state.outcome });
    if (result.state.phase === "opted_out" && conv.state.phase !== "opted_out") tl.add("opt_out", {});

    await insertMessages(conv.id, "bot", result.replies, result.state.lang, { turn_ms: Date.now() - started, channel: opts.channel ?? "chat" });
    for (const r of result.replies) tl.add("message_out", { author: "bot", preview: r.slice(0, 160) });
    await persistTurn(conv, result.state, brand, { outcome: result.outcome, handoff: result.handoff, inbound: true, outbound: result.replies.length > 0 });
    await tl.flush(conv.tms_key_id, conv.awb, conv.id);
    return { messages: result.replies.map((t) => ({ text: t })) };
  });
}

export async function opsTakeover(conversationId: string, user: string): Promise<void> {
  const r = await sql(
    `UPDATE conversations SET takeover_by = $2, takeover_at = now(), updated_at = now()
     WHERE id = $1 AND (takeover_by IS NULL OR takeover_by = $2) RETURNING tms_key_id, awb`,
    [conversationId, user],
  );
  if (!r.rowCount) throw new ServiceError(409, "taken_over", "Another desk agent already holds this conversation");
  const row = r.rows[0] as { tms_key_id: string; awb: string };
  const tl = new Timeline();
  tl.add("takeover", { user });
  await tl.flush(row.tms_key_id, row.awb, conversationId);
}

export async function opsRelease(conversationId: string, user: string): Promise<void> {
  const r = await sql(`UPDATE conversations SET takeover_by = NULL, takeover_at = NULL, updated_at = now() WHERE id = $1 RETURNING tms_key_id, awb`, [conversationId]);
  if (!r.rowCount) throw new ServiceError(404, "conversation_not_found", "No such conversation");
  const row = r.rows[0] as { tms_key_id: string; awb: string };
  const tl = new Timeline();
  tl.add("release", { user });
  await tl.flush(row.tms_key_id, row.awb, conversationId);
}

async function phoneOptedOut(tmsKeyId: string, awb: string): Promise<boolean> {
  const r = await sql(
    `SELECT 1 FROM shipments s JOIN opt_outs o ON o.phone_hash = s.phone_hash WHERE s.tms_key_id = $1 AND s.awb = $2`,
    [tmsKeyId, awb],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function opsSend(conversationId: string, user: string, text: string): Promise<void> {
  const conv = await loadConversation(conversationId);
  if (!conv) throw new ServiceError(404, "conversation_not_found", "No such conversation");
  if (conv.status === "opted_out" || (await phoneOptedOut(conv.tms_key_id, conv.awb)))
    throw new ServiceError(409, "opted_out", "The customer opted out; no more messages may be sent");
  if (conv.takeover_by !== user) throw new ServiceError(409, "not_taken_over", "Take over the conversation before sending");
  const clean = text.trim().slice(0, 2000);
  if (!clean) throw new ServiceError(400, "empty", "Message is empty");
  await insertMessages(conv.id, "ops", [clean], conv.state?.lang ?? null, { user });
  await sql(`UPDATE conversations SET last_outbound_at = now(), updated_at = now() WHERE id = $1`, [conv.id]);
  const tl = new Timeline();
  tl.add("message_out", { author: "ops", user, preview: clean.slice(0, 160) });
  await tl.flush(conv.tms_key_id, conv.awb, conv.id);
}

/**
 * The key for our own "live" tenant (demo chats, NDR polling, webhook). TMS_API_KEY wins if set;
 * otherwise the app provisions its own sandbox tenant once and keeps the key encrypted in Postgres.
 */
export async function liveTmsKey(): Promise<string> {
  if (process.env.TMS_API_KEY) return process.env.TMS_API_KEY;
  const found = await sql<{ key_enc: string }>(`SELECT key_enc FROM tms_keys WHERE label = 'auto-live' ORDER BY created_at LIMIT 1`);
  if (found.rows[0]) return decrypt(found.rows[0].key_enc);
  return withConversationLock("provision-live-tenant", async () => {
    const again = await sql<{ key_enc: string }>(`SELECT key_enc FROM tms_keys WHERE label = 'auto-live' ORDER BY created_at LIMIT 1`);
    if (again.rows[0]) return decrypt(again.rows[0].key_enc);
    const t = await TmsClient.createTenant(process.env.TMS_BASE_URL ?? SANDBOX_BASE_URL, "dellivery-ndr-rescue-live");
    await sql(`INSERT INTO tms_keys (id, key_enc, label, source) VALUES ($1,$2,'auto-live','live') ON CONFLICT (id) DO NOTHING`, [
      tenantIdFromKey(t.api_key),
      encrypt(t.api_key),
    ]);
    return t.api_key;
  });
}

/** How long a visitor waits for the sandbox to create an NDR before judge mode uses one from the feed. */
const DEMO_CREATE_DEADLINE_MS = 8_000;

/**
 * Creates a fresh NDR in the TMS sandbox for our live tenant and starts a conversation on it.
 * If the sandbox cannot create one (it answered 500 on POST /v1/sandbox/ndr for hours on 26 Dec
 * while every read worked), the demo uses a real open NDR from the same tenant's feed with the
 * chosen reason instead, so judge mode still runs end to end against the real TMS.
 */
export async function startDemoConversation(input: { reasonCode: string; language: string; customerName: string; engine?: EngineKind }): Promise<{ conversationId: string; channelToken: string }> {
  const apiKey = await liveTmsKey();
  const tenantId = tenantIdFromKey(apiKey);
  const tl = new Timeline();
  const client = createTmsClient(apiKey, { onEvent: tl.onTms });
  let ndr: NdrEvent;
  let demoCustomer: { name: string; language: string } | undefined;
  try {
    ndr = await client.createSandboxNdr(
      { reason_code: input.reasonCode, language: input.language, customer_name: input.customerName },
      { deadlineMs: DEMO_CREATE_DEADLINE_MS },
    );
  } catch (e) {
    // Only an unavailable or rate-limited sandbox falls back; a 4xx means our request is wrong.
    if (!(e instanceof TmsError) || (e.status < 500 && e.status !== 429)) throw e;
    console.warn("[demo] sandbox could not create an NDR; trying the feed", `${e.status} ${e.code}`);
    const fromFeed = await pickFeedNdr(client, tenantId, input.reasonCode);
    if (!fromFeed) {
      console.warn("[demo] no open feed NDR could be used either", { reason: input.reasonCode, lastReadError: lastFeedReadError });
      throw new ServiceError(503, "tms_unavailable", "The TMS sandbox isn't creating test deliveries right now. Try again in a minute.");
    }
    tl.add("sandbox_create_failed", { status: e.status, code: e.code, used_feed_ndr: fromFeed.ndr_id });
    // The visitor's name and language drive the greeting; the shipment itself is the real one in the TMS.
    demoCustomer = { name: input.customerName, language: input.language };
    ndr = fromFeed;
  }
  await tl.flush(tenantId, ndr.awb, null);
  const r = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "demo", ndr, engine: input.engine, demoCustomer });
  return { conversationId: r.conversationId, channelToken: r.channelToken };
}

/** True when no conversation exists for the NDR and its phone has not opted out. */
async function feedNdrIsFree(tmsKeyId: string, n: NdrEvent): Promise<boolean> {
  const conv = await sql(`SELECT 1 FROM conversations WHERE tms_key_id = $1 AND ndr_id = $2`, [tmsKeyId, n.ndr_id]);
  if (conv.rowCount) return false;
  if (!n.customer?.phone) return true;
  const opted = await sql(`SELECT 1 FROM opt_outs WHERE phone_hash = $1`, [phoneHash(n.customer.phone)]);
  return !opted.rowCount;
}

/**
 * An open NDR with this reason from the live tenant's own feed that no conversation has touched.
 * Looks at shipments the poller already stored first, then at up to three feed pages, and always
 * re-reads the chosen NDR from the TMS so a closed or changed one is never used.
 */
let lastFeedReadError: string | null = null;
function noteReadError(e: unknown): null {
  lastFeedReadError = e instanceof TmsError ? `${e.status} ${e.code}` : e instanceof Error ? e.message.slice(0, 120) : String(e);
  return null;
}

async function pickFeedNdr(client: TmsClient, tmsKeyId: string, reason: string): Promise<NdrEvent | null> {
  lastFeedReadError = null;
  const stored = await sql<{ raw: NdrEvent }>(
    `SELECT s.raw FROM shipments s
      WHERE s.tms_key_id = $1 AND s.reason_code = $2 AND COALESCE(s.tms_status, 'open') = 'open' AND s.raw IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tms_key_id = s.tms_key_id AND c.ndr_id = s.ndr_id)
      ORDER BY s.updated_at DESC LIMIT 5`,
    [tmsKeyId, reason],
  );
  for (const row of stored.rows) {
    const fresh = await client.getNdrByAwb(row.raw.awb).catch(noteReadError);
    if (fresh && (fresh.status ?? "open") === "open" && fresh.reason_code === reason && (await feedNdrIsFree(tmsKeyId, fresh))) return fresh;
  }
  for (let page = 1; page <= 3; page++) {
    const res = await client.listNdr({ status: "open", page, perPage: 50, deadlineMs: 8_000 }).catch(noteReadError);
    for (const n of res?.data ?? []) {
      if (n.reason_code === reason && (n.status ?? "open") === "open" && (await feedNdrIsFree(tmsKeyId, n))) return n;
    }
    if (!res?.next_page) break;
  }
  return null;
}

export interface TickResult {
  remindersSent: number;
  handedOff: number;
  ndrsIngested: number;
  conversationsStarted: number;
  writesRetried: number;
  /** Only when the NDR feed poll did not finish cleanly: why it stopped and the last TMS error. */
  pollProblem?: { stoppedReason: string; pageErrors: number; lastError: string | null };
}

/** Periodic work: one reminder after silence, hand-off after the reminder, resume unfinished writes, poll the NDR feed. */
export async function runTick(opts: { pollPages?: number; maxNewConversations?: number } = {}): Promise<TickResult> {
  const out: TickResult = { remindersSent: 0, handedOff: 0, ndrsIngested: 0, conversationsStarted: 0, writesRetried: 0 };

  const due = await sql<{ id: string; reminder_sent_at: Date | null; last_inbound_at: Date | null }>(
    `SELECT id, reminder_sent_at, last_inbound_at FROM conversations
     WHERE reminder_due_at <= now() AND takeover_by IS NULL AND status IN ('active','awaiting_confirmation')
       AND NOT EXISTS (SELECT 1 FROM shipments s JOIN opt_outs o ON o.phone_hash = s.phone_hash
                       WHERE s.tms_key_id = conversations.tms_key_id AND s.awb = conversations.awb)
     ORDER BY reminder_due_at LIMIT 25`,
  );
  for (const row of due.rows) {
    await withConversationLock(row.id, async () => {
      const conv = await loadConversation(row.id);
      if (!conv || conv.takeover_by || !["active", "awaiting_confirmation"].includes(conv.status)) return;
      const sh = await loadShipment(conv.tms_key_id, conv.awb);
      const brand = await loadBrandConfig(sh.brand);
      const ctx = contextFor(sh, brand);
      const tl = new Timeline();
      if (!conv.state.reminderSent) {
        const r = reminder(ctx, conv.state);
        recordDecisions(tl, r.decisions);
        await insertMessages(conv.id, "bot", r.replies, r.state.lang, { reminder: true });
        if (r.replies.length) tl.add("reminder_sent", {});
        await sql(
          `UPDATE conversations SET state = $2::jsonb, reminder_sent_at = now(), last_outbound_at = now(),
             reminder_due_at = now() + make_interval(mins => $3), updated_at = now() WHERE id = $1`,
          [conv.id, JSON.stringify(r.state), brand.handoffAfterReminderMinutes],
        );
        out.remindersSent++;
      } else {
        const r = noReplyHandoff(ctx, conv.state);
        recordDecisions(tl, r.decisions);
        await insertMessages(conv.id, "bot", r.replies, r.state.lang);
        tl.add("handoff", { reason: "no_reply" });
        await sql(
          `UPDATE conversations SET state = $2::jsonb, status = 'handed_off', outcome = 'no_reply', handoff_reason = 'no_reply',
             resolved_at = COALESCE(resolved_at, now()), reminder_due_at = NULL, updated_at = now() WHERE id = $1`,
          [conv.id, JSON.stringify(r.state)],
        );
        out.handedOff++;
        // Bonus: still silent after the one reminder -> offer an outbound voice call (browser call
        // link) alongside the hand-off, if the brand allows it. Not a second reminder: it is the
        // escalation channel the desk would otherwise use (a phone call).
        if (brand.escalateToVoice) await escalateToVoice(conv.id).catch(() => {});
      }
      await tl.flush(conv.tms_key_id, conv.awb, conv.id);
    });
  }

  // Writes a request left unresolved (deadline, crash, TMS down) are finished here with the same key.
  const resumed = await resumeUnresolvedWrites(
    defaultLedger(),
    async (tenantId) => {
      try {
        return createTmsClient(await apiKeyFor(tenantId));
      } catch {
        return null;
      }
    },
    { limit: 10, deadlineMs: 15_000 },
  );
  out.writesRetried = resumed.succeeded + resumed.failed;

  // Poll the live tenant's NDR feed (the webhook drops events, so polling is the source of truth).
  const liveKey = process.env.ENABLE_POLLING === "false" ? null : await liveTmsKey().catch(() => null);
  if (liveKey) {
    const tmsKeyId = await upsertTmsKey(liveKey, "live");
    const client = createTmsClient(liveKey);
    const fresh: NdrEvent[] = [];
    const seen: NdrEvent[] = [];
    const polled = await pollOpenNdrs(client, {
      maxPages: opts.pollPages ?? 1,
      deadlineMs: 20_000,
      onNdr: async (n) => {
        seen.push(n);
        out.ndrsIngested++;
        // The brief's SLA: reach the customer within 30 minutes of the failed attempt.
        if (Date.now() - new Date(n.attempted_at).getTime() < 30 * 60_000) fresh.push(n);
      },
    });
    if (polled.pageErrors > 0 || !["done", "max_pages"].includes(polled.stoppedReason)) {
      // A poll where every read fails still returns 0 NDRs, so say why (no keys or customer data).
      out.pollProblem = { stoppedReason: polled.stoppedReason, pageErrors: polled.pageErrors, lastError: polled.lastError ?? null };
      console.warn("[tick] NDR poll did not finish cleanly", out.pollProblem);
    }
    await upsertShipments(tmsKeyId, seen);
    for (const n of fresh.slice(0, opts.maxNewConversations ?? 5)) {
      const exists = await sql(`SELECT 1 FROM conversations WHERE tms_key_id = $1 AND ndr_id = $2`, [tmsKeyId, n.ndr_id]);
      if (exists.rowCount) continue;
      await startConversation({ awb: n.awb, tmsApiKey: liveKey, source: "live", ndr: n });
      out.conversationsStarted++;
    }
    await sql(
      `INSERT INTO poll_state (tms_key_id, last_polled_at, last_result) VALUES ($1, now(), $2::jsonb)
       ON CONFLICT (tms_key_id) DO UPDATE SET last_polled_at = now(), last_result = EXCLUDED.last_result`,
      [tmsKeyId, JSON.stringify(out)],
    );
  }
  return out;
}

/** The open question of a conversation, worded for a phone call (one thing at a time, no clock times). */
export async function voiceOpenQuestion(conversationId: string): Promise<string> {
  const conv = await loadConversation(conversationId);
  if (!conv) throw new ServiceError(404, "conversation_not_found", "No such conversation");
  const sh = await loadShipment(conv.tms_key_id, conv.awb);
  const brand = await loadBrandConfig(sh.brand);
  return openQuestionText(contextFor(sh, brand, new Date(), "voice"), conv.state);
}
