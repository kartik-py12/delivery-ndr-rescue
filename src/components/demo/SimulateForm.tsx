"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Loader2 } from "lucide-react";

export const DEMO_REASONS = [
  { code: "CUSTOMER_NOT_REACHABLE", label: "Couldn't reach me", fix: "New slot" },
  { code: "ADDRESS_ISSUE", label: "Address problem", fix: "Address + pincode" },
  { code: "FUTURE_DELIVERY_REQUESTED", label: "Deliver later", fix: "Pick a day" },
  { code: "COD_NOT_READY", label: "Cash not ready", fix: "Switch to prepaid" },
  { code: "CUSTOMER_REFUSED", label: "I refused it", fix: "Check, then return" },
] as const;

export const DEMO_LANGS = [
  { code: "en", label: "English" },
  { code: "hinglish", label: "Hinglish" },
  { code: "hi", label: "हिन्दी" },
  { code: "ta", label: "தமிழ்" },
] as const;

/**
 * Starts a demo chat: the server creates a real NDR in the TMS sandbox and a conversation on it,
 * then we open judge mode (customer chat beside the live ops view).
 */
export function SimulateForm({ compact, onStarted }: { compact?: boolean; onStarted?: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState<string>(DEMO_REASONS[0].code);
  const [language, setLanguage] = useState<string>("hinglish");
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
      const data = (await res.json().catch(() => ({}))) as { message?: string; judgeUrl?: string; url?: string };
      if (!res.ok) throw new Error(data.message ?? "Couldn't start the demo chat");
      onStarted?.();
      router.push(data.judgeUrl ?? data.url ?? "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the demo chat");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={start} className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-ink-2">Why the delivery failed</legend>
        <div className={clsx("grid gap-1.5", compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2")}>
          {DEMO_REASONS.map((r, i) => (
            <label
              key={r.code}
              className={clsx(
                "flex cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                reason === r.code ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-ink hover:border-line-strong",
                i === DEMO_REASONS.length - 1 && "sm:col-span-2",
              )}
            >
              <input type="radio" name="reason" value={r.code} checked={reason === r.code} onChange={() => setReason(r.code)} className="sr-only" />
              <span className="font-medium">{r.label}</span>
              <span className={clsx("text-[11px]", reason === r.code ? "text-canvas/70" : "text-ink-3")}>{r.fix}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-ink-2">Language</legend>
        <div role="radiogroup" className="grid grid-cols-4 gap-1 rounded-md border border-line bg-subtle p-0.5">
          {DEMO_LANGS.map((l) => (
            <label
              key={l.code}
              className={clsx(
                "cursor-pointer rounded-[5px] py-1.5 text-center text-[13px] font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                language === l.code ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink",
              )}
            >
              <input type="radio" name="language" value={l.code} checked={language === l.code} onChange={() => setLanguage(l.code)} className="sr-only" />
              {l.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className="mb-1.5 block text-xs font-medium text-ink-2">Customer first name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Priya"
          autoComplete="off"
          className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
      </label>

      {error && (
        <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-[13px] text-bad-text ring-1 ring-inset ring-bad-line">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-semibold text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Creating the failed delivery…
          </>
        ) : (
          "Start the chat in judge mode"
        )}
      </button>
      <p className="text-center text-[11px] text-ink-3">Demo data only. No phone number needed; any first name works.</p>
    </form>
  );
}
