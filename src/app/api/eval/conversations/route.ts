import { connection } from "next/server";
import { z } from "zod";
import { startConversation } from "@/lib/conversation/service";
import { errorResponse, evalHooksEnabled } from "@/lib/http/errors";

// Test hook used by the automated graders. Contract (keep exactly):
// POST /api/eval/conversations {awb, tms_api_key} -> {conversation_id, messages: [{text}]}
// Optional extra field `engine` ("conductor" | "rules") picks the brain; without it env AGENT_ENGINE decides.
export const maxDuration = 60;

const Body = z.object({ awb: z.string().min(1).max(64), tms_api_key: z.string().min(8).max(200), engine: z.enum(["conductor", "rules"]).optional() });

export async function POST(req: Request) {
  await connection();
  if (!evalHooksEnabled()) return Response.json({ error: "not_found" }, { status: 404 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request", issues: parsed.error.issues }, { status: 400 });
  try {
    const r = await startConversation({ awb: parsed.data.awb.trim(), tmsApiKey: parsed.data.tms_api_key.trim(), source: "eval", engine: parsed.data.engine });
    return Response.json({ conversation_id: r.conversationId, messages: r.messages });
  } catch (e) {
    return errorResponse(e);
  }
}
