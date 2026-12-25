// What the LiveKit worker calls. The worker has no brain of its own: every customer turn goes through
// handleInbound, the same state machine, guards and idempotent TMS write-back as the chat, so a
// voice "yes" and a chat "yes" are the same event on the timeline.

import { sql, withAdvisoryLock } from "@/lib/db";
import { handleInbound, voiceOpenQuestion } from "@/lib/conversation/service";
import type { Lang } from "@/lib/brands/config";
import { FINAL_STATUSES, normalizeLang } from "./config";
import { openingLine, voiceLines, type VoiceLines } from "./lines";
import { toSpeakable, type SpeakOptions } from "./speakable";
import { VoiceError } from "./session";

const ORDER_WORD: Record<Lang, string> = { en: "order", hinglish: "order", hi: "ऑर्डर", ta: "ஆர்டர்" };

/** The customer asked for the tracking number: only then is the AWB read out on a call. */
export const ASKS_AWB = /\b(awb|tracking|track(?:ing)?\s*(?:no|number|id)|consignment)\b|ट्रैकिंग|எண்/i;

/**
 * A turn's replies as ONE utterance. Two say() calls left a gap between "I'm sorry..." and the
 * question; one string is spoken in one breath. Each part ends with a sentence stop so the joins
 * stay sentences.
 */
export function joinSpoken(parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i, all) => (i < all.length - 1 && !/[.!?।]$/.test(p) ? `${p}.` : p))
    .join(" ");
}

/** Voice turns get a shorter TMS write budget than chat: a caller can't wait 40 s in silence. */
export const VOICE_WRITE_DEADLINE_MS = 15_000;

interface ConvRow {
  id: string;
  tms_key_id: string;
  awb: string;
  status: string;
  language: string | null;
  brand: string;
  takeover_by: string | null;
  customer_name: string | null;
  items: { name: string }[] | null;
  reason_code: string | null;
}

async function loadConv(conversationId: string): Promise<ConvRow> {
  const { rows } = await sql<ConvRow>(
    `SELECT c.id, c.tms_key_id, c.awb, CASE WHEN c.status = 'handed_off' AND c.handoff_reason = 'no_reply' THEN 'active' ELSE c.status END AS status, c.language, c.brand, c.takeover_by, c.reason_code, s.customer_name, s.items
       FROM conversations c
       LEFT JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb
      WHERE c.id = $1`,
    [conversationId],
  );
  if (!rows[0]) throw new VoiceError(404, "conversation_not_found", "No such conversation");
  return rows[0];
}

async function addEvent(c: Pick<ConvRow, "tms_key_id" | "awb" | "id">, type: string, payload: Record<string, unknown>) {
  await sql(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload) VALUES ($1,$2,$3,$4,$5::jsonb)`, [
    c.tms_key_id,
    c.awb,
    c.id,
    type,
    JSON.stringify(payload),
  ]);
}

export interface StartResult {
  greeting: string[];
  ended: boolean;
  status: string;
  language: Lang;
  lines: VoiceLines;
}

/** The customer picked up: the opening (with the AI and transcript notice) and the open question. */
export async function voiceStart(conversationId: string): Promise<StartResult> {
  const c = await loadConv(conversationId);
  const lang = normalizeLang(c.language);
  const lines = voiceLines(lang);
  const base = { status: c.status, language: lang, lines };

  if (c.status === "opted_out") return { ...base, greeting: [], ended: true };
  if (c.takeover_by) return { ...base, greeting: [lines.withTeam], ended: true };
  if (FINAL_STATUSES.has(c.status)) return { ...base, greeting: [lines.alreadyDone], ended: true };

  const opening = openingLine(lang, { name: c.customer_name ?? "", item: c.items?.[0]?.name ?? ORDER_WORD[lang], brand: c.brand, reasonCode: c.reason_code });

  // The question the chat is waiting on, worded for a call: one thing at a time, no clock times
  // (reading out the last chat message gave the caller a whole menu at once).
  const question = toSpeakable(await voiceOpenQuestion(c.id), lang, { now: new Date(), reasonCode: c.reason_code });

  // The opening is part of the transcript; the question already is.
  await sql(`INSERT INTO messages (conversation_id, direction, author, text, language, meta) VALUES ($1,'out','bot',$2,$3,$4::jsonb)`, [
    c.id,
    opening,
    lang,
    JSON.stringify({ channel: "voice", voice_opening: true }),
  ]);
  await addEvent(c, "voice_call_answered", { language: lang });
  // One utterance: opening, reason, notice and the first question with no gaps between them.
  return { ...base, greeting: [joinSpoken([opening, question])], ended: false };
}

export interface TurnResult {
  /** What the voice says (speakable form): one utterance per turn, so at most one entry. */
  replies: string[];
  /** The same replies as written to the chat transcript. */
  written: string[];
  ended: boolean;
  status: string;
  language: Lang;
  deduped: boolean;
}

/**
 * Serialises voice turns per conversation and makes a worker retry safe: a turn id seen before
 * returns the replies it produced instead of running the customer's words through the agent twice.
 */
function withTurnLock<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
  return withAdvisoryLock(`voice-turn:${conversationId}`, fn, 55_000);
}

async function maxMessageId(conversationId: string): Promise<number> {
  const { rows } = await sql<{ max: string | null }>(`SELECT max(id) AS max FROM messages WHERE conversation_id = $1`, [conversationId]);
  return Number(rows[0]?.max ?? 0);
}

async function botMessagesBetween(conversationId: string, fromId: number, toId: number): Promise<string[]> {
  const { rows } = await sql<{ text: string }>(
    `SELECT text FROM messages WHERE conversation_id = $1 AND direction = 'out' AND author = 'bot' AND id > $2 AND id <= $3 ORDER BY id`,
    [conversationId, fromId, toId],
  );
  return rows.map((r) => r.text);
}

async function finish(conversationId: string, written: string[], deduped: boolean, customerText = ""): Promise<TurnResult> {
  const c = await loadConv(conversationId);
  const lang = normalizeLang(c.language);
  const lines = voiceLines(lang);
  const ended = FINAL_STATUSES.has(c.status) || !!c.takeover_by;
  const opts: SpeakOptions = { now: new Date(), reasonCode: c.reason_code, keepAwb: ASKS_AWB.test(customerText) };
  const parts = written.map((w) => toSpeakable(w, lang, opts)).filter(Boolean);
  if (c.takeover_by && parts.length === 0) parts.push(lines.withTeam);
  else if (ended && c.status !== "opted_out") parts.push(lines.goodbye);
  const replies = parts.length ? [joinSpoken(parts)] : [];
  return { replies, written, ended, status: c.status, language: lang, deduped };
}

export async function voiceTurn(input: { conversationId: string; text: string; turnId?: string }): Promise<TurnResult> {
  const text = input.text.trim();
  if (!text) return finish(input.conversationId, [], false);

  return withTurnLock(input.conversationId, async () => {
    const c = await loadConv(input.conversationId);
    if (input.turnId) {
      const seen = await sql<{ payload: { from_id: number; to_id: number } }>(
        `SELECT payload FROM events WHERE conversation_id = $1 AND type = 'voice_turn' AND payload->>'turn_id' = $2 ORDER BY id DESC LIMIT 1`,
        [c.id, input.turnId],
      );
      if (seen.rows[0]) {
        const { from_id, to_id } = seen.rows[0].payload;
        return finish(c.id, await botMessagesBetween(c.id, from_id, to_id), true, text);
      }
    }

    const started = Date.now();
    const fromId = await maxMessageId(c.id);
    const r = await handleInbound(c.id, text, { channel: "voice", writeDeadlineMs: VOICE_WRITE_DEADLINE_MS });
    const toId = await maxMessageId(c.id);
    const written = r.messages.map((m) => m.text);
    const out = await finish(c.id, written, false, text);
    // Ids and timings only: the timeline never holds customer text.
    await addEvent(c, "voice_turn", { turn_id: input.turnId ?? null, from_id: fromId, to_id: toId, replies: written.length, ms: Date.now() - started, ended: out.ended });
    return out;
  });
}

export async function voiceEnd(input: { conversationId: string; durationSec: number; reason: string; turns?: number }): Promise<void> {
  const c = await loadConv(input.conversationId);
  await addEvent(c, "voice_call_ended", {
    duration_sec: Math.max(0, Math.round(input.durationSec)),
    reason: input.reason,
    ...(typeof input.turns === "number" ? { turns: input.turns } : {}),
  });
}
