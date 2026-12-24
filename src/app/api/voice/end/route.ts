import { connection } from "next/server";
import { z } from "zod";
import { voiceEnd } from "@/lib/voice/agent-api";
import { isAgentRequest } from "@/lib/voice/auth";
import { voiceErrorResponse, voiceJson } from "@/lib/voice/http";

// Called by the LiveKit worker when the call ends, for any reason: puts it on the timeline.
const Body = z.object({
  conversationId: z.string().min(1).max(64),
  durationSec: z.number().min(0).max(24 * 3600),
  reason: z.string().regex(/^[a-z_]{1,40}$/),
  turns: z.number().int().min(0).max(10_000).optional(),
});

export async function POST(req: Request) {
  await connection();
  if (!isAgentRequest(req.headers.get("authorization"))) return voiceJson({ error: "unauthorized" }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return voiceJson({ error: "invalid_body" }, 400);
  try {
    await voiceEnd(parsed.data);
    return voiceJson({ ok: true });
  } catch (e) {
    return voiceErrorResponse(e);
  }
}
