import { connection } from "next/server";
import { z } from "zod";
import { handleInbound } from "@/lib/conversation/service";
import { errorResponse, evalHooksEnabled } from "@/lib/http/errors";

// Test hook. Contract (keep exactly):
// POST /api/eval/conversations/{id}/messages {text} -> {messages: [{text}]}
// Responds only after the agent has finished acting, including any TMS write-back.
export const maxDuration = 60;

const Body = z.object({ text: z.string().max(4000) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  if (!evalHooksEnabled()) return Response.json({ error: "not_found" }, { status: 404 });
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request", issues: parsed.error.issues }, { status: 400 });
  try {
    // 45 s write budget keeps the whole request inside the 60 s function limit.
    const r = await handleInbound(id, parsed.data.text, { writeDeadlineMs: 45_000, channel: "eval" });
    return Response.json({ messages: r.messages });
  } catch (e) {
    return errorResponse(e);
  }
}
