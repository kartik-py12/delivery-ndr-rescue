import { createHash, timingSafeEqual } from "node:crypto";
import { agentSecret } from "./config";

/**
 * Checks `authorization: Bearer <VOICE_AGENT_SECRET>` from the LiveKit worker in constant time.
 * Both sides are hashed first so the comparison never leaks the secret's length either.
 */
export function isAgentRequest(authorization: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  const secret = agentSecret(env);
  if (!secret || !authorization) return false;
  const m = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!m) return false;
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
