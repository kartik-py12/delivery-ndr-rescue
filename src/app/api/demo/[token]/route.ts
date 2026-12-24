import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDemoDetailByToken } from "@/lib/ops/queries";
import { json, jsonError, serviceError } from "@/lib/ops/http";

const tokenSchema = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);

/**
 * Judge mode's read-only ops view of a demo chat. The link token is the visitor's own credential
 * for that chat, and only conversations created through /api/demo/start (source = demo) answer.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/demo/[token]">) {
  const { token } = await ctx.params;
  if (!tokenSchema.safeParse(token).success) return jsonError(404, "not_found", "This demo link isn't valid.");
  try {
    const detail = await getDemoDetailByToken(token);
    if (!detail) return jsonError(404, "not_found", "No demo conversation for this link.");
    return json(detail);
  } catch (e) {
    return serviceError(e);
  }
}
