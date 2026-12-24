import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/brand/Logo";
import { demoLoginUser } from "@/lib/auth";
import { demoLogin } from "./actions";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

const POINTS = [
  ["Queue", "Saved views for what needs a person, live as the agent works."],
  ["Conversation", "The agent's reasoning per turn, every TMS write, one key to take over."],
  ["Rules", "Per-brand tone, fixes, languages and wording, versioned with restore."],
  ["Metrics", "Rescued %, time to resolve and ₹ per rescued shipment against the ₹10 line."],
];

export default function LoginPage() {
  const demoUser = demoLoginUser();
  return (
    <div className="grid min-h-dvh bg-canvas lg:grid-cols-[1fr_1fr]">
      <div className="flex flex-col px-6 py-6 sm:px-12">
        <Link href="/" className="w-fit" aria-label="Dellivery NDR Rescue home">
          <Logo />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Sign in to the NDR desk</h1>
          <p className="mt-1.5 text-[13.5px] text-ink-3">For the Dellivery desk and ops team.</p>
          <div className="mt-8">
            <Suspense fallback={<div className="h-56" />}>
              <LoginForm />
            </Suspense>
          </div>
          <div className="mt-8 rounded-md border border-dashed border-line-strong bg-surface p-3 text-xs text-ink-2">
            <p className="font-medium text-ink">Test logins</p>
            <p className="num mt-1 font-mono">ritu / ritu-demo · fatima / fatima-demo</p>
            {demoUser && (
              <form action={demoLogin} className="mt-3">
                <button type="submit" className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface">
                  Continue as {demoUser} (demo desk)
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
      <div className="hidden border-l border-line bg-surface lg:flex lg:flex-col lg:justify-center lg:px-14">
        <ul className="max-w-md divide-y divide-line border-y border-line">
          {POINTS.map(([title, text]) => (
            <li key={title} className="py-4">
              <p className="text-[14px] font-semibold text-ink">{title}</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
