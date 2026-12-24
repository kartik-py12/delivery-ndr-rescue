export const maxDuration = 60;
import type { NextRequest } from "next/server";
import { timingSafeEqual, createHash } from "node:crypto";
import { runTick } from "@/lib/conversation/service";
import { json, jsonError, serviceError } from "@/lib/ops/http";

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // no secret configured = endpoint closed, never open
  const header = request.headers.get("authorization");
  const given = header?.startsWith("Bearer ") ? header.slice(7) : request.nextUrl.searchParams.get("secret");
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

async function tick(request: NextRequest) {
  if (!authorized(request)) return jsonError(401, "unauthorized", "Send Authorization: Bearer <CRON_SECRET>.");
  const started = Date.now();
  try {
    const result = await runTick();
    return json({ ok: true, ...result, ms: Date.now() - started });
  } catch (e) {
    return serviceError(e);
  }
}

export const GET = tick;
export const POST = tick;
