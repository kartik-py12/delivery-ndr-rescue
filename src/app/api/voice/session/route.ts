import { connection } from "next/server";
import { z } from "zod";
import { liveKitEnv } from "@/lib/voice/config";
import { voiceErrorResponse, voiceJson } from "@/lib/voice/http";
import { createVoiceSession, declineVoiceSession } from "@/lib/voice/session";

// POST {token}: the ringing screen opened. Dispatches the agent and returns the join details.
// DELETE {token, room}: the customer declined; the room closes so the agent leaves at once.

const token = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);
const PostBody = z.object({ token });
const DeleteBody = z.object({ token, room: z.string().min(8).max(200) });

// Each session dispatches an agent and spends plan minutes: cap it per chat link (per instance).
const hits = new Map<string, number[]>();
function rateLimited(key: string, limit = 5, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > limit;
}

/** Where the worker calls back: an explicit base wins, else this deployment's own origin. */
function callbackBase(req: Request): string {
  const explicit = process.env.VOICE_CALLBACK_BASE_URL?.trim();
  return (explicit || new URL(req.url).origin).replace(/\/+$/, "");
}

export async function POST(req: Request) {
  await connection();
  if (!liveKitEnv()) return voiceJson({ error: "voice_unconfigured", message: "Voice calls aren't set up on this deployment." }, 503);
  const parsed = PostBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return voiceJson({ error: "invalid_body", message: "Send { token }." }, 400);
  if (rateLimited(parsed.data.token)) return voiceJson({ error: "rate_limited", message: "Too many call attempts. Please try again in a few minutes." }, 429);
  try {
    const s = await createVoiceSession(parsed.data.token, { callbackUrl: callbackBase(req) });
    return voiceJson({ url: s.url, token: s.token, room: s.room, brand: s.brand, language: s.language });
  } catch (e) {
    return voiceErrorResponse(e);
  }
}

export async function DELETE(req: Request) {
  await connection();
  if (!liveKitEnv()) return voiceJson({ error: "voice_unconfigured" }, 503);
  const parsed = DeleteBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return voiceJson({ error: "invalid_body", message: "Send { token, room }." }, 400);
  try {
    await declineVoiceSession(parsed.data.token, parsed.data.room);
    return voiceJson({ ok: true });
  } catch (e) {
    return voiceErrorResponse(e);
  }
}
