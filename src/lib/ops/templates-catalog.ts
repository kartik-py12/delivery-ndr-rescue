// The reply templates a brand may override, with their default text per language and tone.
// Defaults are rendered by calling the agent's own template functions with placeholder tokens
// ({name}, {day}…), so the editor starts from the exact wording the agent sends today.
import * as T from "@/lib/agent/templates";
import { dayInfo } from "@/lib/agent/time";
import { applyTone, type Persona, type SlotMenu } from "@/lib/agent/templates";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/agent/overrides";
import type { Lang, Tone } from "@/lib/brands/config";
import { LANGS, type Placeholder } from "./rules";

export interface TemplateEntry {
  key: string;
  label: string;
  group: "Opening" | "Read-back" | "Done" | "Safety and hand-off";
  description: string;
  /** Placeholders an override must keep; the engine's own list (agent/overrides.ts), so the editor and the agent agree. */
  required: Placeholder[];
  /** defaults[tone][lang] */
  defaults: Record<Tone, Record<Lang, string>>;
}

type Render = (lang: Lang, p: Persona, m: SlotMenu) => string;

const SPECS: { key: TemplateKey; label: string; group: TemplateEntry["group"]; description: string; render: Render }[] = [
  { key: "opening_not_reachable", label: "Opening · not reachable", group: "Opening", description: "First message when the courier couldn't reach the customer.", render: (_l, p, m) => T.openingNotReachable(p, m) },
  { key: "opening_future", label: "Opening · deliver later", group: "Opening", description: "First message when the customer asked for a later delivery.", render: (_l, p, m) => T.openingFuture(p, m) },
  { key: "opening_address", label: "Opening · address issue", group: "Opening", description: "First message when the courier couldn't find the address.", render: (_l, p) => T.openingAddress(p) },
  { key: "opening_refused", label: "Opening · refused", group: "Opening", description: "First message after a refused delivery.", render: (_l, p) => T.openingRefused(p, true) },
  { key: "opening_cod", label: "Opening · cash not ready", group: "Opening", description: "First message when cash wasn't ready; offers prepaid or a new day.", render: (_l, p, m) => T.openingCod(p, true, true, m) },
  { key: "confirm_reattempt", label: "Read-back · re-attempt", group: "Read-back", description: "Reads the day and slot back and waits for yes.", render: (l) => T.confirmReattempt(l, "{day}", "{slot}") },
  { key: "confirm_prepaid", label: "Read-back · switch to prepaid", group: "Read-back", description: "Reads the amount back before switching to prepaid.", render: (_l, p) => T.confirmPrepaid(p) },
  { key: "confirm_rto", label: "Read-back · return", group: "Read-back", description: "Confirms a return to the brand.", render: (_l, p) => T.confirmRto(p) },
  { key: "done_reattempt", label: "Done · re-attempt booked", group: "Done", description: "Sent after the TMS confirms the new slot.", render: (_l, p) => T.doneReattempt(p, "{day}", "{slot}", true) },
  { key: "done_address", label: "Done · address updated", group: "Done", description: "Sent after the TMS confirms the new address.", render: (l) => T.doneAddress(l) },
  { key: "done_prepaid", label: "Done · prepaid switched", group: "Done", description: "Sent after the TMS switches the order to prepaid.", render: (l) => T.donePrepaid(l, null) },
  { key: "done_rto", label: "Done · return confirmed", group: "Done", description: "Sent after the TMS confirms the return.", render: (_l, p) => T.doneRto(p) },
  { key: "opt_out_confirm", label: "STOP confirmation", group: "Safety and hand-off", description: "Sent once when the customer opts out. Opt-out itself can't be changed.", render: (l) => T.optOutConfirm(l) },
  { key: "abuse_close", label: "Close after abuse", group: "Safety and hand-off", description: "Polite close with the support contact.", render: (l) => T.abuseClose(l, "{ops}") },
  { key: "human_handoff", label: "Hand-off to a person", group: "Safety and hand-off", description: "When the customer asks for a person.", render: (l) => T.humanHandoff(l, "{ops}") },
  { key: "no_reply_handoff", label: "No reply after reminder", group: "Safety and hand-off", description: "Last message before the desk takes over a silent chat.", render: (l) => T.noReplyHandoff(l) },
  { key: "handoff_generic", label: "Hand-off to the desk", group: "Safety and hand-off", description: "When the agent hands a chat to the desk for any other reason.", render: (l) => T.handoffGeneric(l, "{ops}") },
  { key: "welcome", label: "Welcome back", group: "Opening", description: "When the customer writes first or comes back to the chat.", render: (l) => T.welcome(l) },
];

/** Locked: the address read-back must show the exact address the customer typed. */
export const LOCKED_TEMPLATES = [
  { key: "confirm_address", label: "Read-back · new address", reason: "Must show the exact address, landmark and pincode the customer gave, so it can't be reworded." },
  { key: "bot_answer", label: "Answer · are you a bot?", reason: "Saying plainly that it's an automated assistant is a legal disclosure." },
];

function persona(lang: Lang, tone: Tone): Persona {
  // Placeholder tokens in place of real values; amount is typed as a number in the persona.
  return { lang, tone, name: "{name}", item: "{item}", brand: "{brand}", awb4: AWB_TOKEN, amount: "{amount}" as unknown as number, ops: "{ops}" };
}
// Overrides can't name the AWB (the engine has no {awb} value), so the default wording drops it.
const AWB_TOKEN = "\u0000AWB\u0000";
const stripAwb = (t: string) =>
  t
    .replace(/\s?\(AWB ending \u0000AWB\u0000\)/g, "")
    .replace(/,\s?AWB (?:\.\.\.|…)\u0000AWB\u0000/g, "")
    .replace(/\u0000AWB\u0000/g, "");
const MENU: SlotMenu = { from: "{day}", to: "{day}", sunday: false, slots: "{slot}" };

let cache: TemplateEntry[] | null = null;

export function templateCatalog(): TemplateEntry[] {
  if (cache) return cache;
  cache = SPECS.map((s) => {
    const defaults = { friendly: {}, formal: {} } as Record<Tone, Record<Lang, string>>;
    for (const tone of ["friendly", "formal"] as const) {
      for (const lang of LANGS) defaults[tone][lang] = applyTone(stripAwb(s.render(lang, persona(lang, tone), MENU)), tone);
    }
    const required = [...TEMPLATE_KEYS[s.key]] as Placeholder[];
    return { key: s.key, label: s.label, group: s.group, description: s.description, required, defaults };
  });
  return cache;
}

export function requiredPlaceholders(): Record<string, Placeholder[]> {
  return Object.fromEntries(templateCatalog().map((t) => [t.key, t.required]));
}

/** Sample values for the live preview, localised where the real value would be. The day is the
 *  real next delivery day (tomorrow, or the day after when tomorrow is a Sunday), so the preview
 *  never shows a date that is already wrong. */
export function previewSamples(lang: Lang, brand: { displayName: string; opsContact: string }, now: Date = new Date()): Record<Placeholder, string> {
  const offset = dayInfo(now, 1).weekday === 0 ? 2 : 1;
  const day = T.dayLabel(now, offset, lang);
  return {
    name: lang === "ta" ? "கவியா" : lang === "hi" ? "प्रिया" : "Priya",
    brand: brand.displayName,
    item: "oversized tee",
    day,
    slot: T.slotLabel("evening", lang),
    amount: "649",
    ops: brand.opsContact,
    link: "https://pay.dellivery.in/l/7Q2KX",
  };
}
