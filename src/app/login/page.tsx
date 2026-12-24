import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/brand/Logo";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link href="/" className="w-fit">
          <Logo />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to the NDR desk</h1>
          <p className="mt-1.5 text-sm text-zinc-500">Live queue, conversations, takeover and pilot metrics.</p>
          <div className="mt-8">
            <Suspense fallback={<div className="h-56" />}>
              <LoginForm />
            </Suspense>
          </div>
          <div className="mt-8 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 p-3 text-xs text-zinc-600">
            <p className="font-medium text-zinc-800">Test logins</p>
            <p className="mt-1 font-mono">ritu / ritu-demo · fatima / fatima-demo</p>
          </div>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-zinc-950 lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_70%_30%,rgba(16,185,129,0.25),transparent)]" />
        <div className="relative flex h-full flex-col justify-end p-12 text-zinc-100">
          <blockquote className="max-w-md text-lg leading-relaxed text-zinc-200">
            “Show me only the cases the bot couldn&apos;t close — with the whole chat and every TMS write — and let me take over in one click.”
          </blockquote>
          <p className="mt-4 text-sm text-zinc-400">NDR desk brief, Gurugram</p>
          <div className="mt-10 grid max-w-md grid-cols-3 gap-3 text-sm">
            {[
              ["4", "languages"],
              ["5", "NDR reasons"],
              ["0", "duplicate re-attempts"],
            ].map(([n, l]) => (
              <div key={l} className="rounded-lg border border-white/10 bg-white/5 p-3">
                <div className="text-xl font-semibold text-white">{n}</div>
                <div className="text-xs text-zinc-400">{l}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
