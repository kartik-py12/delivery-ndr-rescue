// Starts a browser "incoming call": checks the customer may be called, creates a LiveKit room,
// dispatches the voice agent into it and mints the customer's join token. The agent is dispatched
// while the phone is still ringing, so a free-plan cold start (10–20 s) hides behind the ring.

import { randomBytes } from "node:crypto";
import { AccessToken, AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import { sql } from "@/lib/db";
import type { Lang } from "@/lib/brands/config";
import { FINAL_STATUSES, MAX_CALL_SEC, RING_TIMEOUT_SEC, liveKitEnv, normalizeLang, voiceProfiles, type LiveKitEnv, type VoiceProfile } from "./config";

export class VoiceError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** What the worker receives as dispatch metadata (JSON, well under LiveKit's 512 KiB limit). */
export interface DispatchMetadata {
  conversationId: string;
  language: Lang;
  callbackUrl: string;
  customerIdentity: string;
  voices: Record<Lang, VoiceProfile>;
  keyterms: string[];
  ringTimeoutSec: number;
  maxCallSec: number;
}

export interface CallInfo {
  conversationId: string;
  brand: string;
  language: Lang;
  item: string;
  /** A judge-mode demo chat: the call screen links back to the split view and the ops console. */
  demo: boolean;
}

export interface SessionResult extends CallInfo {
  url: string;
  token: string;
  room: string;
}

interface CallRow {
  id: string;
  status: string;
  language: string | null;
  brand: string;
  tms_key_id: string;
  awb: string;
  takeover_by: string | null;
  phone_hash: string | null;
  items: { name: string }[] | null;
  source?: string | null;
}

export async function loadCallByToken(token: string): Promise<CallRow | null> {
  const { rows } = await sql<CallRow>(
    `SELECT c.id, CASE WHEN c.status = 'handed_off' AND c.handoff_reason = 'no_reply' THEN 'active' ELSE c.status END AS status, c.language, c.brand, c.tms_key_id, c.awb, c.takeover_by, c.source, s.phone_hash, s.items
       FROM conversations c
       LEFT JOIN shipments s ON s.tms_key_id = c.tms_key_id AND s.awb = c.awb
      WHERE c.channel_token = $1`,
    [token],
  );
  return rows[0] ?? null;
}

async function isOptedOut(row: CallRow): Promise<boolean> {
  if (row.status === "opted_out") return true;
  if (!row.phone_hash) return false;
  // STOP is permanent across shipments, exactly as for chat.
  const r = await sql(`SELECT 1 FROM opt_outs WHERE phone_hash = $1`, [row.phone_hash]);
  return (r.rowCount ?? 0) > 0;
}

/** Refuses a call the customer must not (or need not) get. Shared by the page and the route. */
export async function assertCallable(row: CallRow | null): Promise<CallRow> {
  if (!row) throw new VoiceError(404, "not_found", "This call link isn't valid.");
  if (await isOptedOut(row)) throw new VoiceError(403, "opted_out", "You asked us not to contact you, so we won't call.");
  if (row.takeover_by) throw new VoiceError(409, "with_team", "A member of our team is already handling this on chat.");
  if (FINAL_STATUSES.has(row.status)) throw new VoiceError(409, "nothing_to_do", "Nothing more is needed for this delivery.");
  return row;
}

export function callInfo(row: CallRow): CallInfo {
  return { conversationId: row.id, brand: row.brand, language: normalizeLang(row.language), item: row.items?.[0]?.name ?? "order", demo: row.source === "demo" };
}

export function roomNameFor(conversationId: string, rand = randomBytes(4).toString("hex")): string {
  return `ndr-${conversationId}-${rand}`;
}

export function roomBelongsTo(room: string, conversationId: string): boolean {
  return room.startsWith(`ndr-${conversationId}-`) && /^[A-Za-z0-9_-]+$/.test(room);
}

export interface LiveKitPort {
  dispatch(room: string, agentName: string, metadata: string): Promise<void>;
  token(identity: string, room: string): Promise<string>;
  deleteRoom(room: string): Promise<void>;
}

export function liveKitPort(env: LiveKitEnv): LiveKitPort {
  const dispatcher = new AgentDispatchClient(env.apiUrl, env.apiKey, env.apiSecret);
  const rooms = new RoomServiceClient(env.apiUrl, env.apiKey, env.apiSecret);
  return {
    async dispatch(room, agentName, metadata) {
      // Dispatch creates the room if it doesn't exist (https://docs.livekit.io/agents/server/agent-dispatch.md).
      await dispatcher.createDispatch(room, agentName, { metadata });
    },
    async token(identity, room) {
      const at = new AccessToken(env.apiKey, env.apiSecret, { identity, name: "Customer", ttl: "15m" });
      at.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true });
      return at.toJwt();
    },
    async deleteRoom(room) {
      await rooms.deleteRoom(room);
    },
  };
}

export async function createVoiceSession(
  channelToken: string,
  opts: { callbackUrl: string },
  deps: { env?: LiveKitEnv | null; port?: LiveKitPort } = {},
): Promise<SessionResult> {
  const env = deps.env === undefined ? liveKitEnv() : deps.env;
  if (!env) throw new VoiceError(503, "voice_unconfigured", "Voice calls aren't set up on this deployment.");
  const row = await assertCallable(await loadCallByToken(channelToken));
  const info = callInfo(row);
  const port = deps.port ?? liveKitPort(env);

  const room = roomNameFor(row.id);
  const identity = `customer-${row.id}`;
  const voices = voiceProfiles();
  const metadata: DispatchMetadata = {
    conversationId: row.id,
    language: info.language,
    callbackUrl: opts.callbackUrl,
    customerIdentity: identity,
    voices,
    // Nova-3 keyterm prompting: names the recogniser would otherwise mishear.
    keyterms: [...new Set(["Dellivery", row.brand, info.item].filter((k) => k && k.length <= 60))],
    ringTimeoutSec: RING_TIMEOUT_SEC,
    maxCallSec: MAX_CALL_SEC,
  };

  try {
    await port.dispatch(room, env.agentName, JSON.stringify(metadata));
  } catch (e) {
    console.error("[voice] dispatch failed", e instanceof Error ? e.message : e);
    throw new VoiceError(503, "voice_unavailable", "The voice assistant can't take calls right now. Please continue on chat.");
  }
  const token = await port.token(identity, room);

  const v = voices[info.language];
  await sql(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload) VALUES ($1,$2,$3,'voice_call_started',$4::jsonb)`, [
    row.tms_key_id,
    row.awb,
    row.id,
    JSON.stringify({ room, language: info.language, stt: `${v.stt.model}/${v.stt.language}`, tts: v.tts.provider }),
  ]);

  return { ...info, url: env.url, token, room };
}

/** The customer declined the ringing call: close the room so the agent leaves at once. */
export async function declineVoiceSession(channelToken: string, room: string, deps: { env?: LiveKitEnv | null; port?: LiveKitPort } = {}): Promise<void> {
  const env = deps.env === undefined ? liveKitEnv() : deps.env;
  if (!env) throw new VoiceError(503, "voice_unconfigured", "Voice calls aren't set up on this deployment.");
  const row = await loadCallByToken(channelToken);
  if (!row || !roomBelongsTo(room, row.id)) throw new VoiceError(404, "not_found", "No such call.");
  const port = deps.port ?? liveKitPort(env);
  await port.deleteRoom(room).catch(() => {});
  await sql(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload) VALUES ($1,$2,$3,'voice_call_declined',$4::jsonb)`, [
    row.tms_key_id,
    row.awb,
    row.id,
    JSON.stringify({ room }),
  ]);
}
