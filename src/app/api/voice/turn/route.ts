import { connection } from "next/server";
import { z } from "zod";
import { voiceTurn } from "@/lib/voice/agent-api";
import { isAgentRequest } from "@/lib/voice/auth";
import { voiceErrorResponse, voiceJson } from "@/lib/voice/http";

// Called by the LiveKit worker (not the browser) with each final customer transcript.
// Runs the same state machine as chat and answers with what the voice should say.
export const maxDuration = 60;

const Body = z.object({
  conversationId: z.string().min(1).max(64),
  text: z.string().max(2000),
  language: z.string().max(16).optional(),
  // Same id on a retry: the turn runs once and the retry gets the first run's replies.
  turnId: z.string().min(1).max(80).optional(),
});

export async function POST(req: Request) {
  await connection();
  if (!isAgentRequest(req.headers.get("authorization"))) return voiceJson({ error: "unauthorized" }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return voiceJson({ error: "invalid_body", issues: parsed.error.issues }, 400);
  try {
    const r = await voiceTurn(parsed.data);
    return voiceJson(r);
  } catch (e) {
    return voiceErrorResponse(e);
  }
}
