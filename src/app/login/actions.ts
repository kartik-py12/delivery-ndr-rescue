"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { checkCredentials, clearSessionCookie, demoLoginUser, safeNextPath, setSessionCookie } from "@/lib/auth";

export interface LoginState {
  error?: string;
  username?: string;
}

const schema = z.object({
  username: z.string().trim().min(1, "Enter your username").max(64),
  password: z.string().min(1, "Enter your password").max(256),
  next: z.string().max(512).optional(),
});

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({
    username: form.get("username") ?? "",
    password: form.get("password") ?? "",
    next: form.get("next") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input", username: String(form.get("username") ?? "") };

  const user = checkCredentials(parsed.data.username, parsed.data.password);
  if (!user) {
    // A small fixed delay makes password guessing slower without locking real users out.
    await new Promise((r) => setTimeout(r, 400));
    return { error: "That username and password don't match.", username: parsed.data.username };
  }
  await setSessionCookie(user);
  redirect(safeNextPath(parsed.data.next));
}

/** Signs in as the demo desk user, only where demoLoginUser allows it. */
export async function demoLogin(form: FormData): Promise<void> {
  const user = demoLoginUser();
  if (!user) redirect("/login");
  await setSessionCookie(user);
  const next = form.get("next");
  redirect(safeNextPath(typeof next === "string" ? next : undefined));
}

export async function logout(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}
