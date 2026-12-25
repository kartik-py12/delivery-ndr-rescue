export const maxDuration = 60;
import type { NextRequest } from "next/server";
import { z } from "zod";
import { startDemoConversation } from "@/lib/conversation/service";
import { REASONS } from "@/lib/ops/format";
import { json, jsonError, serviceError } from "@/lib/ops/http";

const body = z.object({
  reasonCode: z.enum(REASONS),
  language: z.enum(["en", "hi", "hinglish", "ta"]),
  // Letters (any script), spaces, dots, hyphens and apostrophes; it's only used to greet the visitor.
  customerName: z
    .string()
    .trim()
    .min(1, "Enter a first name")
    .max(40, "Keep the name under 40 characters")
    .regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u, "Use letters only"),
  // Optional: which brain runs this chat (default: env AGENT_ENGINE, else the rules engine).
  engine: z.enum(["conductor", "rules"]).optional(),
});

// Each demo creates an NDR in the TMS sandbox, so cap how fast one visitor can create them.
const recent = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (recent.get(ip) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  recent.set(ip, list);
  if (recent.size > 5000) recent.clear();
  return list.length > 6;
}

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", parsed.error.issues[0]?.message ?? "Pick a reason, a language and a name.");
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (limited(ip)) return jsonError(429, "rate_limited", "Too many demo chats in a minute. Try again shortly.");
  try {
    const { conversationId, channelToken } = await startDemoConversation(parsed.data);
    // url stays the plain customer chat for older clients; judgeUrl opens the split view.
    return json({ conversationId, channelToken, url: `/c/${channelToken}`, judgeUrl: `/demo/${channelToken}` }, { status: 201 });
  } catch (e) {
    return serviceError(e);
  }
}
