import type { NextRequest } from "next/server";
import { getConversation } from "@/lib/ops/queries";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/ops/conversations/[id]">) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  try {
    const detail = await getConversation(id);
    if (!detail) return jsonError(404, "not_found", "No conversation with that id.");
    return json(detail);
  } catch (e) {
    return serviceError(e);
  }
}
