"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Loader2, MessageCircle, Phone } from "lucide-react";
import { DEMO_LANGS } from "./SimulateForm";

type Mode = "chat" | "call";

/**
 * One click to try it: creates a "couldn't reach you" failed delivery in the TMS sandbox and opens
 * either judge mode (chat beside the live ops console) or the incoming call screen straight away.
 */
export function QuickStart() {
  const router = useRouter();
  const [language, setLanguage] = useState<string>("en");
  const [busy, setBusy] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(mode: Mode) {
    setBusy(mode);
    setError(null);
    try {
      const res = await fetch("/api/demo/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reasonCode: "CUSTOMER_NOT_REACHABLE", language, customerName: "Guest" }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; judgeUrl?: string; channelToken?: string };
      if (!res.ok || !data.channelToken) throw new Error(data.message ?? "Couldn't start the demo");
      router.push(mode === "call" ? `/call/${encodeURIComponent(data.channelToken)}` : (data.judgeUrl ?? `/demo/${encodeURIComponent(data.channelToken)}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the demo");
      setBusy(null);
    }
  }

  return (
    <div className="mt-8 max-w-[560px]">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => start("chat")}
          disabled={busy !== null}
          className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-5 text-sm font-semibold text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {busy === "chat" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MessageCircle className="size-4" aria-hidden />}
          Start a chat
        </button>
        <button
          type="button"
          onClick={() => start("call")}
          disabled={busy !== null}
          className="inline-flex h-11 items-center gap-2 rounded-md border border-line-strong bg-surface px-5 text-sm font-semibold text-ink transition-colors hover:border-ink disabled:opacity-60"
        >
          {busy === "call" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Phone className="size-4" aria-hidden />}
          Start a call
        </button>
        <div role="radiogroup" aria-label="Customer's language" className="ml-1 flex rounded-md border border-line bg-subtle p-0.5">
          {DEMO_LANGS.map((l) => (
            <label
              key={l.code}
              className={clsx(
                "cursor-pointer rounded-[5px] px-2.5 py-1.5 text-[12px] font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                language === l.code ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink",
              )}
            >
              <input type="radio" name="quick-language" value={l.code} checked={language === l.code} onChange={() => setLanguage(l.code)} className="sr-only" />
              {l.label}
            </label>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[12px] text-ink-3">
        {busy ? "Creating a failed delivery in the TMS sandbox…" : "Creates a real failed delivery in the TMS sandbox. The call rings in your browser; no phone number needed."}
      </p>
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-bad-soft px-3 py-2 text-[13px] text-bad-text ring-1 ring-inset ring-bad-line">
          {error}
        </p>
      )}
    </div>
  );
}
