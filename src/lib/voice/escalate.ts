// Ops escalation hook: after the no-reply reminder, the conversation service may offer the customer
// a call (brand config escalateToVoice). This posts the call link into the chat once and records it.

import { sql } from "@/lib/db";
import { FINAL_STATUSES, liveKitEnv, normalizeLang } from "./config";
import { callOfferMessage } from "./lines";

export type EscalateResult = { offered: true; url: string } | { offered: false; reason: "voice_disabled" | "not_found" | "not_callable" | "already_offered" };

/** Absolute link when the deployment knows its public URL, else a path the chat page can open. */
export function callUrl(token: string, env: Record<string, string | undefined> = process.env): string {
  const path = `/call/${encodeURIComponent(token)}`;
  const explicit = env.PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (explicit) return `${explicit}${path}`;
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return vercel ? `https://${vercel}${path}` : path;
}

export async function escalateToVoice(conversationId: string, env: Record<string, string | undefined> = process.env): Promise<EscalateResult> {
  // Never offer a call that can't connect.
  if (env.NEXT_PUBLIC_VOICE_ENABLED !== "true" || !liveKitEnv(env)) return { offered: false, reason: "voice_disabled" };

  const { rows } = await sql<{ id: string; tms_key_id: string; awb: string; status: string; language: string | null; channel_token: string; takeover_by: string | null; phone_hash: string | null }>(
    `SELECT c.id, c.tms_key_id, c.awb, CASE WHEN c.status = 'handed_off' AND c.handoff_reason = 'no_reply' THEN 'active' ELSE c.status END AS status, c.language, c.channel_token, c.takeover_by, s.phone_hash
       FROM conversations c
       LEFT JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb
      WHERE c.id = $1`,
    [conversationId],
  );
  const c = rows[0];
  if (!c) return { offered: false, reason: "not_found" };
  if (c.takeover_by || FINAL_STATUSES.has(c.status)) return { offered: false, reason: "not_callable" };
  if (c.phone_hash && ((await sql(`SELECT 1 FROM opt_outs WHERE phone_hash = $1`, [c.phone_hash])).rowCount ?? 0) > 0) {
    return { offered: false, reason: "not_callable" };
  }
  const prior = await sql(`SELECT 1 FROM events WHERE conversation_id = $1 AND type = 'voice_call_offered' LIMIT 1`, [c.id]);
  if ((prior.rowCount ?? 0) > 0) return { offered: false, reason: "already_offered" };

  const lang = normalizeLang(c.language);
  const url = callUrl(c.channel_token, env);
  await sql(`INSERT INTO messages (conversation_id, direction, author, text, language, meta) VALUES ($1,'out','bot',$2,$3,$4::jsonb)`, [
    c.id,
    callOfferMessage(lang, url),
    lang,
    JSON.stringify({ voice_offer: true }),
  ]);
  await sql(`UPDATE conversations SET last_outbound_at = now(), updated_at = now() WHERE id = $1`, [c.id]);
  // The link carries the chat token, so the timeline records only that a call was offered.
  await sql(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload) VALUES ($1,$2,$3,'voice_call_offered',$4::jsonb)`, [
    c.tms_key_id,
    c.awb,
    c.id,
    JSON.stringify({ language: lang }),
  ]);
  return { offered: true, url };
}
