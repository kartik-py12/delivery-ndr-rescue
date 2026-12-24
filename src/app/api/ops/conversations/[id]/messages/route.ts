export const maxDuration = 60;
import type { NextRequest } from "next/server";
import { z } from "zod";
import { opsSend } from "@/lib/conversation/service";
import { getConversation } from "@/lib/ops/queries";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

const body = z.object({ text: z.string().trim().min(1, "Message is empty").max(2000, "Keep messages under 2,000 characters") });

export async function POST(request: NextRequest, ctx: RouteContext<"/api/ops/conversations/[id]/messages">) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", parsed.error.issues[0]?.message ?? "Send { text }.");
  try {
    const before = await getConversation(id);
    if (!before) return jsonError(404, "not_found", "No conversation with that id.");
    if (before.conversation.takeoverBy !== auth.user) {
      return jsonError(409, "not_taken_over", before.conversation.takeoverBy ? `${before.conversation.takeoverBy} is handling this chat.` : "Take over the chat before sending.");
    }
    if (before.conversation.status === "opted_out") return jsonError(409, "opted_out", "The customer opted out; no more messages can be sent.");
    await opsSend(id, auth.user, parsed.data.text);
    return json(await getConversation(id));
  } catch (e) {
    return serviceError(e);
  }
}
