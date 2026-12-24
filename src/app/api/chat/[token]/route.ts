export const maxDuration = 60;
import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleInbound } from "@/lib/conversation/service";
import { getChatByToken, getChatMessages } from "@/lib/ops/queries";
import { json, jsonError, serviceError } from "@/lib/ops/http";

// The token in the URL is the customer's only credential, so reject anything that isn't token-shaped early.
const tokenSchema = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);
const postBody = z.object({
  text: z.string().trim().min(1, "Type a message").max(1000, "Messages can be up to 1,000 characters"),
  after: z.number().int().min(0).optional(),
});

// Per-instance flood guard: a chat link shouldn't be able to drive unbounded agent (and LLM) work.
const hits = new Map<string, number[]>();
function rateLimited(token: string, limit = 20, windowMs = 60_000) {
  const now = Date.now();
  const recent = (hits.get(token) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(token, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > limit;
}

function view(c: { brand: string; status: string; language: string | null }) {
  return { brand: c.brand, status: c.status, language: c.language };
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/chat/[token]">) {
  const { token } = await ctx.params;
  if (!tokenSchema.safeParse(token).success) return jsonError(404, "not_found", "This chat link isn't valid.");
  const after = Math.max(0, Number(request.nextUrl.searchParams.get("after") ?? 0) || 0);
  try {
    const convo = await getChatByToken(token);
    if (!convo) return jsonError(404, "not_found", "This chat link isn't valid or has expired.");
    return json({ conversation: view(convo), messages: await getChatMessages(convo.id, after) });
  } catch (e) {
    return serviceError(e);
  }
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/chat/[token]">) {
  const { token } = await ctx.params;
  if (!tokenSchema.safeParse(token).success) return jsonError(404, "not_found", "This chat link isn't valid.");
  const parsed = postBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", parsed.error.issues[0]?.message ?? "Send { text }.");
  if (rateLimited(token)) return jsonError(429, "rate_limited", "You're sending messages too quickly. Please wait a moment.");
  try {
    const convo = await getChatByToken(token);
    if (!convo) return jsonError(404, "not_found", "This chat link isn't valid or has expired.");
    if (convo.status === "closed") return jsonError(409, "closed", "This chat has ended.");
    await handleInbound(convo.id, parsed.data.text);
    const fresh = (await getChatByToken(token)) ?? convo;
    return json({ conversation: view(fresh), messages: await getChatMessages(convo.id, parsed.data.after ?? 0) });
  } catch (e) {
    return serviceError(e);
  }
}
