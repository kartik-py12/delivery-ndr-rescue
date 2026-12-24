import { connection } from "next/server";
import { z } from "zod";
import { voiceStart } from "@/lib/voice/agent-api";
import { isAgentRequest } from "@/lib/voice/auth";
import { voiceErrorResponse, voiceJson } from "@/lib/voice/http";

// Called by the LiveKit worker once the customer has picked up: the opening lines to speak
// (AI and transcript notice first) and the fixed lines the worker needs during the call.
const Body = z.object({ conversationId: z.string().min(1).max(64) });

export async function POST(req: Request) {
  await connection();
  if (!isAgentRequest(req.headers.get("authorization"))) return voiceJson({ error: "unauthorized" }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return voiceJson({ error: "invalid_body" }, 400);
  try {
    return voiceJson(await voiceStart(parsed.data.conversationId));
  } catch (e) {
    return voiceErrorResponse(e);
  }
}
