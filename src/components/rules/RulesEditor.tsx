"use client";

import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Check, Lock, Plus, RotateCcw, X } from "lucide-react";
import type { BrandConfig, Lang } from "@/lib/brands/config";
import type { StoredBrand } from "@/lib/ops/brands";
import { LANGUAGE_NAMES, formatDateTime } from "@/lib/ops/format";
import { CONVERSATIONAL_EXTRA_INR_PER_CHAT, LANGS, LOCKED_GUARDRAILS, PLATFORM_LIMITS, SLOTS, changeLabel, diffConfigs, fieldErrors, makeBrandRulesSchema, type FieldErrors, type Placeholder } from "@/lib/ops/rules";
import type { TemplateEntry } from "@/lib/ops/templates-catalog";
import { Button, Card, CardHeader, InlineError, Pill, Segmented } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";
import { TemplateEditor } from "./TemplateEditor";
import { VersionHistory } from "./VersionHistory";

const CONFIG_KEYS = [
  "brand",
  "displayName",
  "tone",
  "replyStyle",
  "allowedActions",
  "languages",
  "reminderAfterMinutes",
  "handoffAfterReminderMinutes",
  "opsContact",
  "reattemptWindowDays",
  "allowedSlots",
  "maxOffTopicTurns",
  "maxUnclearTurns",
  "escalateToVoice",
  "blockedPhrases",
  "templateOverrides",
] as const satisfies readonly (keyof BrandConfig)[];

/** Only the profile fields, in a stable shape, so diffs and saves ignore list metadata. */
function pickConfig(b: BrandConfig): BrandConfig {
  return Object.fromEntries(CONFIG_KEYS.map((k) => [k, structuredClone(b[k])])) as unknown as BrandConfig;
}

const ACTIONS: { key: keyof BrandConfig["allowedActions"]; label: string; help: string }[] = [
  { key: "reattempt", label: "Book a new delivery slot", help: "Re-attempt within the window below." },
  { key: "address_update", label: "Correct the address", help: "With landmark and a serviceable pincode." },
  { key: "prepaid", label: "Switch to prepaid", help: "The TMS sends the payment link." },
  { key: "rto", label: "Return to the brand", help: "After one gentle check." },
];

const WINDOW_LABEL = ["Today only", "Up to tomorrow", "Up to 2 days", "Up to 3 days"];

export function RulesEditor({
  brands: initialBrands,
  initialBrand,
  catalog,
  lockedTemplates,
  samples,
  me,
}: {
  brands: StoredBrand[];
  initialBrand: string;
  catalog: TemplateEntry[];
  lockedTemplates: { key: string; label: string; reason: string }[];
  samples: Record<string, Record<Placeholder, string>>;
  me: string;
}) {
  const [brands, setBrands] = useState(initialBrands);
  const [brandKey, setBrandKey] = useState(initialBrand);
  const current = brands.find((b) => b.brand === brandKey) ?? brands[0];
  const [saved, setSaved] = useState<BrandConfig>(() => pickConfig(current));
  const [draft, setDraft] = useState<BrandConfig>(() => pickConfig(current));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  const schema = useMemo(() => makeBrandRulesSchema(Object.fromEntries(catalog.map((t) => [t.key, t.required]))), [catalog]);
  const result = useMemo(() => schema.safeParse(draft), [schema, draft]);
  const clientErrors = useMemo(() => (result.success ? {} : fieldErrors(result.error.issues)), [result]);
  const changes = useMemo(() => diffConfigs(saved, draft), [saved, draft]);
  const dirty = changes.length > 0;
  const errors: FieldErrors = { ...serverErrors, ...clientErrors };
  // Field errors appear once a field has changed, or for everything after a save attempt.
  const show = (path: string) => (attempted || changes.some((c) => c.path === path || c.path.startsWith(`${path}.`)) ? errors[path] : undefined);

  // Keep ?brand= in the URL so a profile can be linked to.
  useEffect(() => {
    const url = `/ops/rules?brand=${encodeURIComponent(brandKey)}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, [brandKey]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  function selectBrand(b: string) {
    if (b === brandKey) return;
    if (dirty && !window.confirm(`Discard ${changes.length} unsaved change${changes.length === 1 ? "" : "s"} to ${draft.displayName}?`)) return;
    const next = brands.find((x) => x.brand === b);
    if (!next) return;
    setBrandKey(b);
    setSaved(pickConfig(next));
    setDraft(pickConfig(next));
    setServerErrors({});
    setAttempted(false);
    setNote("");
  }

  const patch = (p: Partial<BrandConfig>) => {
    setDraft((d) => ({ ...d, ...p }));
    setServerErrors({});
  };

  function applySaved(cfg: BrandConfig, version: number, message: string) {
    const clean = pickConfig({ ...cfg, brand: brandKey });
    setSaved(clean);
    setDraft(clean);
    setBrands((list) => list.map((b) => (b.brand === brandKey ? { ...b, ...clean, stored: true, version, updatedAt: new Date().toISOString() } : b)));
    setNote("");
    setAttempted(false);
    setServerErrors({});
    setFlash(message);
    setHistoryKey((k) => k + 1);
    setTimeout(() => setFlash(null), 3500);
  }

  async function save() {
    setAttempted(true);
    if (!result.success || !dirty) return;
    setSaving(true);
    try {
      const res = await fetch("/api/ops/rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ config: draft, note: note.trim() || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; fields?: FieldErrors; version?: number; config?: BrandConfig };
      if (!res.ok) {
        setServerErrors({ _form: data.message ?? `Couldn't save (${res.status})`, ...(data.fields ?? {}) });
        return;
      }
      applySaved(data.config ?? draft, data.version ?? 0, `Saved as v${data.version}`);
    } catch {
      setServerErrors({ _form: "Couldn't reach the server. Your changes are still here; try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_300px]">
      {/* Brand list */}
      <nav aria-label="Brands" className="lg:sticky lg:top-4">
        <label className="lg:hidden">
          <span className="sr-only">Brand</span>
          <select value={brandKey} onChange={(e) => selectBrand(e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink">
            {brands.map((b) => (
              <option key={b.brand} value={b.brand}>
                {b.displayName}
              </option>
            ))}
          </select>
        </label>
        <ul className="hidden rounded-lg border border-line bg-surface p-1 lg:block">
          {brands.map((b) => (
            <li key={b.brand}>
              <button
                type="button"
                onClick={() => selectBrand(b.brand)}
                aria-current={b.brand === brandKey ? "true" : undefined}
                className={clsx(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px]",
                  b.brand === brandKey ? "bg-subtle font-medium text-ink" : "text-ink-2 hover:bg-subtle/70 hover:text-ink",
                )}
              >
                <span className="truncate">{b.displayName}</span>
                {b.version ? <span className="num shrink-0 font-mono text-[10.5px] text-ink-3">v{b.version}</span> : <span className="shrink-0 text-[10.5px] text-ink-3">default</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {/* Editor */}
      <div className="min-w-0 space-y-4 pb-24">
        <Card>
          <CardHeader title="Voice" description="How the agent introduces the brand and how formal it sounds." />
          <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
            <Field label="Display name" htmlFor="displayName" error={show("displayName")}>
              <input id="displayName" value={draft.displayName} onChange={(e) => patch({ displayName: e.target.value })} className={inputCls(!!show("displayName"))} />
            </Field>
            <Field label="Support contact" htmlFor="opsContact" error={show("opsContact")} help="Shown when the agent closes or hands off.">
              <input id="opsContact" value={draft.opsContact} onChange={(e) => patch({ opsContact: e.target.value })} className={inputCls(!!show("opsContact"))} />
            </Field>
            <Field label="Tone" help={draft.tone === "formal" ? "Formal greetings, no emoji." : "Warm greetings, light emoji."}>
              <Segmented
                label="Tone"
                value={draft.tone}
                onChange={(tone) => patch({ tone })}
                options={[
                  { value: "friendly", label: "Friendly" },
                  { value: "formal", label: "Formal" },
                ]}
              />
            </Field>
            <Field
              label="Reply style"
              help={
                draft.replyStyle === "guided"
                  ? "Fixed, pre-approved replies, like a menu. Cheapest; the same words every time."
                  : `The model words each reply to fit what the customer said, in their language. About ₹${CONVERSATIONAL_EXTRA_INR_PER_CHAT.toFixed(2)} more per chat. Every reply is checked: same dates, amounts and links, no promises, or the fixed reply goes out.`
              }
            >
              <Segmented
                label="Reply style"
                value={draft.replyStyle ?? "conversational"}
                onChange={(replyStyle) => patch({ replyStyle })}
                options={[
                  { value: "conversational", label: "Conversational" },
                  { value: "guided", label: "Guided" },
                ]}
              />
            </Field>
            <Field label="Languages the agent may reply in" error={show("languages")} help="Others fall back to English.">
              <div className="flex flex-wrap gap-1.5">
                {LANGS.map((l) => (
                  <ToggleChip
                    key={l}
                    on={draft.languages.includes(l)}
                    onClick={() => patch({ languages: draft.languages.includes(l) ? draft.languages.filter((x) => x !== l) : [...draft.languages, l] })}
                  >
                    {LANGUAGE_NAMES[l]}
                  </ToggleChip>
                ))}
              </div>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="What the agent may do" description="Switch off a fix and the agent never offers it for this brand; it hands those cases to the desk." />
          <ul className="divide-y divide-line border-t border-line">
            {ACTIONS.map((a) => (
              <li key={a.key} className="flex items-center justify-between gap-4 px-4 py-2.5">
                <label htmlFor={`act-${a.key}`} className="min-w-0 cursor-pointer">
                  <span className="block text-[13px] font-medium text-ink">{a.label}</span>
                  <span className="block text-xs text-ink-3">{a.help}</span>
                </label>
                <Switch id={`act-${a.key}`} label={a.label} checked={draft.allowedActions[a.key]} onCheckedChange={(v) => patch({ allowedActions: { ...draft.allowedActions, [a.key]: v } })} />
              </li>
            ))}
          </ul>
          {show("allowedActions") && (
            <div className="px-4 pb-3">
              <InlineError>{show("allowedActions")}</InlineError>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Re-attempt window" description="The TMS accepts today to 3 days ahead, never Sundays. A brand can only narrow this." />
          <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
            <Field label="Days ahead" error={show("reattemptWindowDays")} help={WINDOW_LABEL[draft.reattemptWindowDays] ?? ""}>
              <Segmented
                label="Re-attempt window in days"
                value={String(draft.reattemptWindowDays) as "0" | "1" | "2" | "3"}
                onChange={(v) => patch({ reattemptWindowDays: Number(v) })}
                options={(["0", "1", "2", "3"] as const).map((v) => ({ value: v, label: v === "0" ? "Today" : `+${v}` }))}
              />
            </Field>
            <Field label="Delivery slots" error={show("allowedSlots")} help="Morning till noon · afternoon 12–4 · evening 4–8.">
              <div className="flex flex-wrap gap-1.5">
                {SLOTS.map((s) => (
                  <ToggleChip
                    key={s}
                    on={draft.allowedSlots.includes(s)}
                    onClick={() => patch({ allowedSlots: draft.allowedSlots.includes(s) ? draft.allowedSlots.filter((x) => x !== s) : [...draft.allowedSlots, s] })}
                  >
                    {s[0].toUpperCase() + s.slice(1)}
                  </ToggleChip>
                ))}
              </div>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Timing and escalation" description="When the agent nudges, when it gives up, and when a person takes over." />
          <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
            <Field label="Reminder after silence (minutes)" htmlFor="reminder" error={show("reminderAfterMinutes")}>
              <NumberInput id="reminder" value={draft.reminderAfterMinutes} min={PLATFORM_LIMITS.minReminderMinutes} max={PLATFORM_LIMITS.maxReminderMinutes} onChange={(v) => patch({ reminderAfterMinutes: v })} invalid={!!show("reminderAfterMinutes")} />
            </Field>
            <Field label="Hand to the desk after the reminder (minutes)" htmlFor="handoff" error={show("handoffAfterReminderMinutes")}>
              <NumberInput id="handoff" value={draft.handoffAfterReminderMinutes} min={PLATFORM_LIMITS.minHandoffMinutes} max={PLATFORM_LIMITS.maxHandoffMinutes} onChange={(v) => patch({ handoffAfterReminderMinutes: v })} invalid={!!show("handoffAfterReminderMinutes")} />
            </Field>
            <Field label="Off-topic turns before hand-off" error={show("maxOffTopicTurns")} help="The platform allows at most 3.">
              <Segmented label="Off-topic turns" value={String(draft.maxOffTopicTurns) as "1" | "2" | "3"} onChange={(v) => patch({ maxOffTopicTurns: Number(v) })} options={(["1", "2", "3"] as const).map((v) => ({ value: v, label: v }))} />
            </Field>
            <Field label="Unclear turns before hand-off" error={show("maxUnclearTurns")} help="The platform allows at most 3.">
              <Segmented label="Unclear turns" value={String(draft.maxUnclearTurns) as "1" | "2" | "3"} onChange={(v) => patch({ maxUnclearTurns: Number(v) })} options={(["1", "2", "3"] as const).map((v) => ({ value: v, label: v }))} />
            </Field>
            <div className="flex items-center justify-between gap-4 rounded-md border border-line px-3 py-2.5 sm:col-span-2">
              <label htmlFor="voice" className="cursor-pointer">
                <span className="block text-[13px] font-medium text-ink">Offer a voice call before handing off</span>
                <span className="block text-xs text-ink-3">After the reminder, the agent offers to call instead of going straight to the desk.</span>
              </label>
              <Switch id="voice" label="Offer a voice call before handing off" checked={draft.escalateToVoice} onCheckedChange={(v) => patch({ escalateToVoice: v })} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Blocked phrases" description="If a customer writes one of these, the chat goes straight to a person (for example legal threats or VIP complaints)." />
          <div className="px-4 pb-4">
            <PhraseInput phrases={draft.blockedPhrases} onChange={(blockedPhrases) => patch({ blockedPhrases })} errors={errors} attempted={attempted} />
          </div>
        </Card>

        <TemplateEditor
          catalog={catalog}
          locked={lockedTemplates}
          tone={draft.tone}
          languages={draft.languages as Lang[]}
          overrides={draft.templateOverrides}
          onChange={(templateOverrides) => patch({ templateOverrides })}
          samples={samples}
          brandName={draft.displayName}
          opsContact={draft.opsContact}
          errors={errors}
        />

        <VersionHistory key={`${brandKey}-${historyKey}`} brand={brandKey} current={saved} onRestored={(cfg, v) => applySaved(cfg, v, `Restored as v${v}`)} />
      </div>

      {/* Guardrails + save */}
      <aside className="space-y-4 lg:col-span-2 xl:sticky xl:top-4 xl:col-span-1" aria-label="Locked guardrails and save">
        <Card>
          <CardHeader title="Locked guardrails" description="Apply to every brand. No setting here can switch them off." />
          <ul className="space-y-2.5 px-4 pb-4">
            {LOCKED_GUARDRAILS.map((g) => (
              <li key={g.title} className="flex gap-2.5">
                <Lock className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
                <div>
                  <p className="text-[12.5px] font-medium text-ink">{g.title}</p>
                  <p className="text-[11.5px] leading-snug text-ink-3">{g.reason}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <SaveBar
          changes={changes}
          note={note}
          onNote={setNote}
          onSave={save}
          onDiscard={() => {
            setDraft(saved);
            setServerErrors({});
            setAttempted(false);
          }}
          saving={saving}
          invalid={!result.success}
          formError={serverErrors._form ?? (attempted && !result.success ? `${Object.keys(clientErrors).length} field${Object.keys(clientErrors).length === 1 ? " needs" : "s need"} attention before saving.` : undefined)}
          flash={flash}
          version={current?.version ?? null}
          updatedAt={current?.updatedAt ?? null}
          me={me}
        />
      </aside>
    </div>
  );
}

function SaveBar({
  changes,
  note,
  onNote,
  onSave,
  onDiscard,
  saving,
  invalid,
  formError,
  flash,
  version,
  updatedAt,
  me,
}: {
  changes: ReturnType<typeof diffConfigs>;
  note: string;
  onNote: (v: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  saving: boolean;
  invalid: boolean;
  formError?: string;
  flash: string | null;
  version: number | null;
  updatedAt: string | null;
  me: string;
}) {
  const dirty = changes.length > 0;
  return (
    <Card className={clsx("fixed inset-x-3 bottom-3 z-20 shadow-pop xl:static xl:shadow-none", !dirty && !flash && !formError && "max-xl:hidden")}>
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-semibold text-ink">{dirty ? `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}` : "All changes saved"}</p>
          <span className="num text-[11px] text-ink-3">{version ? `live v${version}` : "platform defaults"}</span>
        </div>
        {flash && (
          <p role="status" className="flex items-center gap-1.5 rounded-md bg-ok-soft px-2.5 py-1.5 text-[12px] text-ok-text">
            <Check className="size-3.5" aria-hidden /> {flash}. The agent uses it from the next message.
          </p>
        )}
        {dirty && (
          <ul className="max-h-40 space-y-1 overflow-y-auto text-[11.5px] scrollbar-thin">
            {changes.slice(0, 12).map((c) => (
              <li key={c.path} className="flex gap-1.5">
                <span className="mt-[5px] size-1 shrink-0 rounded-full bg-accent" aria-hidden />
                <span className="min-w-0 text-ink-2">
                  <span className="font-medium text-ink">{changeLabel(c.path)}</span>{" "}
                  <span className="break-words">{c.path.startsWith("templateOverrides") ? (c.after ? "edited" : "reset to default") : `${c.before || "—"} → ${c.after || "—"}`}</span>
                </span>
              </li>
            ))}
            {changes.length > 12 && <li className="text-ink-3">and {changes.length - 12} more</li>}
          </ul>
        )}
        {dirty && (
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-3">Change note (shown in history)</span>
            <input value={note} onChange={(e) => onNote(e.target.value)} maxLength={200} placeholder="e.g. Festive week: evening slots only" className={inputCls(false)} />
          </label>
        )}
        {formError && <InlineError>{formError}</InlineError>}
        <div className="flex gap-2">
          <Button variant="accent" className="flex-1" onClick={onSave} disabled={!dirty || saving} aria-disabled={invalid}>
            {saving ? "Saving…" : dirty ? "Save as new version" : "Saved"}
          </Button>
          {dirty && (
            <Button variant="ghost" onClick={onDiscard} disabled={saving}>
              <RotateCcw className="size-3.5" aria-hidden /> Discard
            </Button>
          )}
        </div>
        {updatedAt && <p className="text-[11px] text-ink-3">Last saved {formatDateTime(updatedAt)} IST · you are signed in as {me}</p>}
      </div>
    </Card>
  );
}

export function inputCls(invalid: boolean) {
  return clsx(
    "h-9 w-full rounded-md border bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:ring-2",
    invalid ? "border-bad-line focus:ring-bad/20" : "border-line-strong focus:border-accent focus:ring-accent/15",
  );
}

function Field({ label, htmlFor, help, error, children }: { label: string; htmlFor?: string; help?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      {htmlFor ? (
        <label htmlFor={htmlFor} className="mb-1.5 block text-[12px] font-medium text-ink-2">
          {label}
        </label>
      ) : (
        <p className="mb-1.5 text-[12px] font-medium text-ink-2">{label}</p>
      )}
      {children}
      {error ? <InlineError>{error}</InlineError> : help ? <p className="mt-1.5 text-[11.5px] text-ink-3">{help}</p> : null}
    </div>
  );
}

function ToggleChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onClick}
      className={clsx(
        "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium transition-colors",
        on ? "border-accent-line bg-accent-soft text-accent-text" : "border-line bg-surface text-ink-3 hover:text-ink",
      )}
    >
      {on && <Check className="size-3.5" aria-hidden />}
      {children}
    </button>
  );
}

function NumberInput({ id, value, min, max, onChange, invalid }: { id: string; value: number; min: number; max: number; onChange: (v: number) => void; invalid: boolean }) {
  return <input id={id} type="number" inputMode="numeric" min={min} max={max} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} className={clsx(inputCls(invalid), "num w-32")} />;
}

function PhraseInput({ phrases, onChange, errors, attempted }: { phrases: string[]; onChange: (p: string[]) => void; errors: FieldErrors; attempted: boolean }) {
  const [text, setText] = useState("");
  const add = () => {
    const v = text.trim();
    if (!v) return;
    onChange([...phrases, v]);
    setText("");
  };
  const listError = Object.entries(errors).find(([k]) => k.startsWith("blockedPhrases"))?.[1];
  return (
    <div>
      <div className="flex gap-2">
        <label htmlFor="phrase" className="sr-only">
          Add a blocked phrase
        </label>
        <input
          id="phrase"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          maxLength={60}
          placeholder="legal notice, consumer court, police complaint…"
          className={inputCls(false)}
        />
        <Button onClick={add} disabled={!text.trim()}>
          <Plus className="size-3.5" aria-hidden /> Add
        </Button>
      </div>
      {phrases.length > 0 ? (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {phrases.map((p, i) => (
            <li key={`${p}-${i}`}>
              <Pill tone={errors[`blockedPhrases.${i}`] ? "bad" : "neutral"} className="h-6 pr-1 text-[12px]">
                {p}
                <button type="button" onClick={() => onChange(phrases.filter((_, j) => j !== i))} className="rounded p-0.5 hover:bg-muted" aria-label={`Remove ${p}`}>
                  <X className="size-3" />
                </button>
              </Pill>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[11.5px] text-ink-3">None yet. STOP, abuse and refund asks are already handled for every brand.</p>
      )}
      {listError && (attempted || phrases.length > 0) && <InlineError>{listError}</InlineError>}
    </div>
  );
}
