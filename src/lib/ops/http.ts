import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ServiceError } from "@/lib/conversation/service";

export function jsonError(status: number, error: string, message?: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(message ? { message } : {}), ...(extra ?? {}) }, { status, headers: { "cache-control": "no-store" } });
}

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, { ...init, headers: { "cache-control": "no-store", ...(init?.headers ?? {}) } });
}

/** Re-checks the ops session inside the handler; the proxy is only the first gate. */
export async function opsUserOr401(): Promise<{ user: string } | { response: NextResponse }> {
  const session = await getSession();
  if (!session) return { response: jsonError(401, "unauthorized", "Sign in to the ops console.") };
  return { user: session.user };
}

export function serviceError(e: unknown) {
  // Service errors carry a status and a message written for the visitor; pass them through.
  if (e instanceof ServiceError) return jsonError(e.status, e.code, e.message);
  const message = e instanceof Error ? e.message : String(e);
  if (/not implemented/i.test(message)) return jsonError(501, "not_implemented", "The conversation service isn't wired up yet.");
  console.error("[api]", e);
  return jsonError(500, "internal_error", "Something went wrong. Try again.");
}
