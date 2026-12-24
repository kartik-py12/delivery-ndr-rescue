import type { NextRequest } from "next/server";
import { opsRelease } from "@/lib/conversation/service";
import { getConversation } from "@/lib/ops/queries";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/ops/conversations/[id]/release">) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  try {
    const before = await getConversation(id);
    if (!before) return jsonError(404, "not_found", "No conversation with that id.");
    if (!before.conversation.takeoverBy) return json(before);
    await opsRelease(id, auth.user);
    return json(await getConversation(id));
  } catch (e) {
    return serviceError(e);
  }
}
