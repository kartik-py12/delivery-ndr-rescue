"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowRight, Loader2 } from "lucide-react";

const REASONS = [
  { code: "CUSTOMER_NOT_REACHABLE", label: "Couldn't reach me", hint: "Book a new slot" },
  { code: "ADDRESS_ISSUE", label: "Address problem", hint: "Fix address + pincode" },
  { code: "FUTURE_DELIVERY_REQUESTED", label: "Deliver later", hint: "Pick a day (no Sundays)" },
  { code: "COD_NOT_READY", label: "Cash not ready", hint: "Switch to prepaid" },
  { code: "CUSTOMER_REFUSED", label: "I refused it", hint: "Gentle check, then return" },
] as const;

const LANGS = [
  { code: "en", label: "English" },
  { code: "hinglish", label: "Hinglish" },
  { code: "hi", label: "हिन्दी" },
  { code: "ta", label: "தமிழ்" },
] as const;

export function DemoStart() {
  const router = useRouter();
  const [reason, setReason] = useState<string>(REASONS[0].code);
  const [language, setLanguage] = useState<string>("en");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/demo/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reasonCode: reason, language, customerName: name.trim() || "Guest" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { message?: string }).message ?? "Couldn't start the demo");
      router.push((data as { url: string }).url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the demo");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={start} className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl shadow-zinc-900/5 sm:p-6">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600">Live demo</p>
      <h2 className="mt-1 text-lg font-semibold tracking-tight">Try it as a customer</h2>
      <p className="mt-1 text-sm text-zinc-500">We create a real failed delivery in the TMS sandbox and open your chat.</p>

      <fieldset className="mt-5">
        <legend className="mb-2 text-xs font-medium text-zinc-700">Why did the delivery fail?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {REASONS.map((r) => (
            <label
              key={r.code}
              className={clsx(
                "flex cursor-pointer flex-col rounded-lg border px-3 py-2 transition-colors",
                reason === r.code ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300",
                r.code === "CUSTOMER_REFUSED" && "sm:col-span-2",
              )}
            >
              <input type="radio" name="reason" value={r.code} checked={reason === r.code} onChange={() => setReason(r.code)} className="sr-only" />
              <span className="text-[13px] font-medium">{r.label}</span>
              <span className={clsx("text-[11px]", reason === r.code ? "text-zinc-300" : "text-zinc-500")}>{r.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-4">
        <legend className="mb-2 text-xs font-medium text-zinc-700">Language</legend>
        <div className="grid grid-cols-4 gap-1 rounded-lg bg-zinc-100 p-1">
          {LANGS.map((l) => (
            <label
              key={l.code}
              className={clsx("cursor-pointer rounded-md py-1.5 text-center text-[13px] font-medium", language === l.code ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800")}
            >
              <input type="radio" name="language" value={l.code} checked={language === l.code} onChange={() => setLanguage(l.code)} className="sr-only" />
              {l.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="mt-4 block">
        <span className="mb-2 block text-xs font-medium text-zinc-700">Your first name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Priya"
          autoComplete="given-name"
          className="h-10 w-full rounded-lg border border-zinc-300 px-3 text-sm outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
        />
      </label>

      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700 ring-1 ring-inset ring-rose-200">{error}</p>}

      <button
        type="submit"
        disabled={busy}
        className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:bg-emerald-400"
      >
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Creating your delivery…
          </>
        ) : (
          <>
            Start the chat <ArrowRight className="size-4" />
          </>
        )}
      </button>
      <p className="mt-2 text-center text-[11px] text-zinc-400">Demo data only. Use any first name; no phone number needed.</p>
    </form>
  );
}
