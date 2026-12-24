"use client";

import { useActionState, useState } from "react";
import clsx from "clsx";
import { Check, ChevronDown } from "lucide-react";
import type { BrandConfig } from "@/lib/brands/config";
import { LANGUAGE_NAMES, formatDateTime } from "@/lib/ops/format";
import { saveBrand, type SaveState } from "@/app/ops/brands/actions";
import { Button, LangBadge, Pill } from "@/components/ui/primitives";

const ACTIONS: { key: keyof BrandConfig["allowedActions"]; label: string; hint: string }[] = [
  { key: "reattempt", label: "Re-attempt", hint: "Book a new delivery slot" },
  { key: "address_update", label: "Address fix", hint: "Correct the address after a pincode check" },
  { key: "prepaid", label: "Switch to prepaid", hint: "TMS sends a payment link" },
  { key: "rto", label: "Return (RTO)", hint: "Only after one gentle check" },
];

export function BrandEditor({ cfg }: { cfg: BrandConfig & { stored: boolean; updatedAt: string | null } }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<SaveState, FormData>(saveBrand, {});
  const enabled = ACTIONS.filter((a) => cfg.allowedActions[a.key]).length;
  const input = "h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-zinc-400";

  return (
    <div className="rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <span className="flex size-9 items-center justify-center rounded-lg bg-zinc-100 text-sm font-semibold text-zinc-700">{cfg.brand.charAt(0)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-zinc-900">{cfg.displayName}</span>
          <span className="text-xs text-zinc-500">
            {cfg.tone === "formal" ? "Formal" : "Friendly"} tone · {enabled}/4 actions · reminder after {cfg.reminderAfterMinutes}m
          </span>
        </span>
        <span className="hidden items-center gap-1 sm:flex">
          {cfg.languages.map((l) => (
            <LangBadge key={l} lang={l} />
          ))}
        </span>
        {cfg.stored ? <Pill tone="emerald">Custom</Pill> : <Pill>Defaults</Pill>}
        <ChevronDown className={clsx("size-4 text-zinc-400 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <form action={action} className="space-y-5 border-t border-zinc-100 px-4 py-4">
          <input type="hidden" name="brand" value={cfg.brand} />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-700">Display name (shown to customers)</span>
              <input name="displayName" defaultValue={cfg.displayName} className={input} required maxLength={80} />
            </label>
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-zinc-700">Tone</legend>
              <div className="flex gap-2">
                {(["friendly", "formal"] as const).map((t) => (
                  <label key={t} className="flex h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-zinc-200 text-sm has-[:checked]:border-zinc-900 has-[:checked]:bg-zinc-900 has-[:checked]:text-white">
                    <input type="radio" name="tone" value={t} defaultChecked={cfg.tone === t} className="sr-only" />
                    {t === "friendly" ? "Friendly" : "Formal"}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <fieldset>
            <legend className="mb-2 text-xs font-medium text-zinc-700">Allowed actions</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ACTIONS.map((a) => (
                <label key={a.key} className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 p-3 has-[:checked]:border-emerald-300 has-[:checked]:bg-emerald-50/50">
                  <input type="checkbox" name={`action_${a.key}`} defaultChecked={cfg.allowedActions[a.key]} className="peer sr-only" />
                  <span className="relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-zinc-200 transition-colors peer-checked:bg-emerald-500 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 peer-focus-visible:ring-offset-2 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-4" />
                  <span>
                    <span className="block text-sm font-medium text-zinc-900">{a.label}</span>
                    <span className="text-xs text-zinc-500">{a.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-xs font-medium text-zinc-700">Reply languages (others fall back to English)</legend>
            <div className="flex flex-wrap gap-2">
              {Object.entries(LANGUAGE_NAMES).map(([code, name]) => (
                <label key={code} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 px-3 text-[13px] text-zinc-600 has-[:checked]:border-zinc-900 has-[:checked]:bg-zinc-900 has-[:checked]:text-white">
                  <input type="checkbox" name="languages" value={code} defaultChecked={cfg.languages.includes(code as BrandConfig["languages"][number])} className="sr-only" />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-700">Reminder after silence (min)</span>
              <input name="reminderAfterMinutes" type="number" min={5} max={1440} defaultValue={cfg.reminderAfterMinutes} className={input} required />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-700">Hand to desk after reminder (min)</span>
              <input name="handoffAfterReminderMinutes" type="number" min={5} max={2880} defaultValue={cfg.handoffAfterReminderMinutes} className={input} required />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-medium text-zinc-700">Ops contact (shown on close / hand-off)</span>
              <input name="opsContact" defaultValue={cfg.opsContact} className={input} required maxLength={120} />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-4">
            <p className="text-xs text-zinc-500">
              {state.ok ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                  <Check className="size-3.5" /> Saved — the agent uses this on its next message.
                </span>
              ) : state.error ? (
                <span className="font-medium text-rose-600">{state.error}</span>
              ) : cfg.updatedAt ? (
                `Last saved ${formatDateTime(cfg.updatedAt)} IST`
              ) : (
                "Using platform defaults"
              )}
            </p>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? "Saving…" : "Save brand settings"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
