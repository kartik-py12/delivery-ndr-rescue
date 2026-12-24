// Server-side session access for pages, server actions and route handlers.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  getSessionSecret,
  verifySessionToken,
  type Session,
} from "./session";

export * from "./session";

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  // Expiry checks read the clock, which must happen at request time, not during prerendering.
  await connection();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value, getSessionSecret());
}

/** For pages and server actions: the proxy already gates /ops, but every entry point re-checks. */
export async function requireUser(): Promise<string> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user;
}

export async function setSessionCookie(user: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, createSessionToken(user, getSessionSecret()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}
