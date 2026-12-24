// Pure session helpers (no Next.js imports) so the proxy, route handlers and tests share one implementation.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "ndr_ops";
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // one desk shift

const DEFAULT_USERS = "ritu:ritu-demo,fatima:fatima-demo";
const DEV_SECRET = "dev-only-insecure-ops-secret-do-not-use-in-production";

export interface OpsUser {
  username: string;
  password: string;
}

export interface Session {
  user: string;
  exp: number; // unix seconds
}

export function parseOpsUsers(raw: string | undefined = process.env.OPS_USERS): OpsUser[] {
  const source = raw && raw.trim() ? raw : DEFAULT_USERS;
  return source
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf(":");
      return i <= 0 ? null : { username: pair.slice(0, i).trim().toLowerCase(), password: pair.slice(i + 1) };
    })
    .filter((u): u is OpsUser => !!u && !!u.username && !!u.password);
}

/**
 * One-click "continue as the demo desk user" for judges and visitors. Only while the built-in demo
 * users are in effect (OPS_USERS unset) and DEMO_LOGIN is not "false": a real deployment that sets
 * its own users never offers it.
 */
export function demoLoginUser(env: Record<string, string | undefined> = process.env): string | null {
  if (env.DEMO_LOGIN === "false") return null;
  if (env.OPS_USERS && env.OPS_USERS.trim()) return null;
  return parseOpsUsers("")[0]?.username ?? null;
}

function safeEqual(a: string, b: string): boolean {
  // Hash first so lengths match and the comparison time doesn't leak the password length.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function checkCredentials(username: string, password: string, users: OpsUser[] = parseOpsUsers()): string | null {
  const name = username.trim().toLowerCase();
  let match: string | null = null;
  for (const u of users) {
    // No early exit, so a wrong username costs the same as a wrong password.
    if (safeEqual(u.username, name) && safeEqual(u.password, password)) match = u.username;
  }
  return match;
}

let warned = false;
export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  if (env.APP_SECRET && env.APP_SECRET.length >= 16) return env.APP_SECRET;
  if (env.NODE_ENV === "production" && env.DATABASE_URL) {
    // A deploy without APP_SECRET still gets a secret nobody outside can guess, instead of the public dev string.
    if (!warned) console.error("[auth] APP_SECRET is not set; deriving the session secret from DATABASE_URL. Set APP_SECRET.");
    warned = true;
    return createHash("sha256").update(`ndr-ops-session:${env.DATABASE_URL}`).digest("hex");
  }
  if (!warned && env.NODE_ENV !== "test") console.warn("[auth] APP_SECRET is not set; using the insecure development secret.");
  warned = true;
  return DEV_SECRET;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

function sign(body: string, secret: string): string {
  return b64url(createHmac("sha256", secret).update(body).digest());
}

export function createSessionToken(user: string, secret: string, nowSec = Math.floor(Date.now() / 1000), ttl = SESSION_TTL_SECONDS): string {
  const body = b64url(Buffer.from(JSON.stringify({ user, exp: nowSec + ttl } satisfies Session)));
  return `${body}.${sign(body, secret)}`;
}

export function verifySessionToken(token: string | undefined | null, secret: string, nowSec = Math.floor(Date.now() / 1000)): Session | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expected = sign(body, secret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<Session>;
    if (typeof parsed.user !== "string" || typeof parsed.exp !== "number") return null;
    if (parsed.exp <= nowSec) return null;
    return { user: parsed.user, exp: parsed.exp };
  } catch {
    return null;
  }
}

/** Only allow same-site relative redirects after login, so ?next= can't bounce users to another site. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/ops";
  return next;
}
