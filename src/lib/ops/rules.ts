// DIY brand rules: the per-brand tenant profile ops can edit, and the validation that keeps every
// edit inside the platform guardrails. A brand can only tighten what the agent may do, never
// loosen it. Pure (no DB, no Next.js) so the editor validates live with the same code the server
// enforces on save.
import { z } from "zod";
import { findForbiddenPromises } from "@/lib/agent/guard";
import { OVERRIDE_PLACEHOLDERS } from "@/lib/agent/overrides";
import type { BrandConfig, Lang } from "@/lib/brands/config";

export const LANGS: Lang[] = ["en", "hinglish", "hi", "ta"];
export const SLOTS = ["morning", "afternoon", "evening"] as const;

/** Hard limits set by the platform and the TMS; brand values must stay inside them. */
export const PLATFORM_LIMITS = {
  maxReattemptWindowDays: 3, // TMS accepts today .. today+3
  maxOffTopicTurns: 3,
  maxUnclearTurns: 3,
  minReminderMinutes: 5,
  maxReminderMinutes: 24 * 60,
  minHandoffMinutes: 5,
  maxHandoffMinutes: 48 * 60,
  maxBlockedPhrases: 40,
  maxTemplateChars: 600,
} as const;

/** Values that can appear in a template override; the engine (agent/overrides.ts) fills them per conversation. */
export const PLACEHOLDERS = OVERRIDE_PLACEHOLDERS;
export type Placeholder = (typeof PLACEHOLDERS)[number];

export const PLACEHOLDER_HELP: Record<Placeholder, string> = {
  name: "customer's first name",
  brand: "brand display name",
  item: "first item in the order",
  day: "the day being read back, in the chat's language",
  slot: "the time slot, in the chat's language",
  amount: "COD amount in rupees",
  ops: "brand's support contact",
  link: "payment link (added on its own line if you leave it out)",
};

export interface LockedGuardrail {
  title: string;
  reason: string;
}

/** Shown read-only on the rules page: no brand setting can switch these off. */
export const LOCKED_GUARDRAILS: LockedGuardrail[] = [
  { title: "STOP is always honoured", reason: "Opt-outs are stored by hashed phone and never messaged again, across every brand." },
  { title: "PII is masked before any AI call and in logs", reason: "The model and the server logs only ever see masked text and first names; full details stay in the desk-only console." },
  { title: "No refunds, discounts, free delivery or cashback", reason: "Every reply and every override passes the promise guard in all four languages." },
  { title: "TMS limits: today to 3 days, no Sundays, 3 slots", reason: "The TMS rejects anything else; the window can only shrink." },
  { title: "Every change is read back and confirmed", reason: "Dates, addresses and payment switches get a yes before any write." },
  { title: "At most one write per conversation", reason: "Idempotency keys and the ledger make a second re-attempt impossible." },
];

const PLACEHOLDER_RE = /\{([a-zA-Z_]+)\}/g;

export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]))];
}

export function renderTemplate(text: string, vars: Partial<Record<Placeholder, string>>): string {
  return text.replace(PLACEHOLDER_RE, (whole, k: string) => (k in vars && vars[k as Placeholder] !== undefined ? String(vars[k as Placeholder]) : whole));
}

/** Problems with one override, in the order a person should fix them. Empty = valid. */
export function overrideIssues(text: string, required: readonly string[]): string[] {
  const issues: string[] = [];
  const trimmed = text.trim();
  if (!trimmed) return ["Write a message, or reset to the default."];
  // A promise is the most serious problem, so it is reported first.
  const promises = findForbiddenPromises(trimmed);
  if (promises.length) issues.push(`Reads as a promise the agent may not make: “${promises[0]}”. Rephrase without refunds, discounts, free delivery, cashback or guarantees.`);
  if (trimmed.length > PLATFORM_LIMITS.maxTemplateChars) issues.push(`Keep it under ${PLATFORM_LIMITS.maxTemplateChars} characters (now ${trimmed.length}).`);
  const used = placeholdersIn(trimmed);
  const unknown = used.filter((p) => !(PLACEHOLDERS as readonly string[]).includes(p));
  if (unknown.length) issues.push(`Unknown placeholder${unknown.length > 1 ? "s" : ""}: ${unknown.map((u) => `{${u}}`).join(", ")}.`);
  const missing = required.filter((r) => !used.includes(r));
  if (missing.length) issues.push(`Keep ${missing.map((m) => `{${m}}`).join(", ")}: the customer must see ${missing.length > 1 ? "these details" : "this detail"} read back.`);
  return issues;
}

/** The editable part of a brand profile (BrandConfig minus the brand key). */
export type BrandRules = Omit<BrandConfig, "brand"> & { brand: string };

/**
 * Server and client share this schema. `required` maps template keys to the placeholders an
 * override must keep, computed from the default templates.
 */
/** Extra model cost of a Conversational chat over a Guided one, measured on the messy eval set (₹0.027 per chat over 32 hidden chats, 25 Dec 2026). */
export const CONVERSATIONAL_EXTRA_INR_PER_CHAT = 0.03;

export function makeBrandRulesSchema(required: Record<string, readonly string[]>) {
  const slot = z.enum(SLOTS);
  const lang = z.enum(["en", "hi", "hinglish", "ta"]);
  return z
    .object({
      brand: z.string().trim().min(1).max(80),
      displayName: z.string().trim().min(1, "Give the brand a display name").max(80),
      tone: z.enum(["friendly", "formal"]),
      replyStyle: z.enum(["conversational", "guided"]).default("conversational"),
      allowedActions: z.object({ reattempt: z.boolean(), address_update: z.boolean(), prepaid: z.boolean(), rto: z.boolean() }),
      languages: z.array(lang).min(1, "Keep at least one language"),
      reminderAfterMinutes: z.coerce
        .number()
        .int("Whole minutes only")
        .min(PLATFORM_LIMITS.minReminderMinutes, `At least ${PLATFORM_LIMITS.minReminderMinutes} minutes`)
        .max(PLATFORM_LIMITS.maxReminderMinutes, "At most 24 hours"),
      handoffAfterReminderMinutes: z.coerce
        .number()
        .int("Whole minutes only")
        .min(PLATFORM_LIMITS.minHandoffMinutes, `At least ${PLATFORM_LIMITS.minHandoffMinutes} minutes`)
        .max(PLATFORM_LIMITS.maxHandoffMinutes, "At most 48 hours"),
      opsContact: z.string().trim().min(3, "Add a support contact customers can use").max(120),
      reattemptWindowDays: z.coerce.number().int().min(0).max(PLATFORM_LIMITS.maxReattemptWindowDays, "The TMS allows at most 3 days ahead"),
      allowedSlots: z.array(slot).min(1, "Keep at least one delivery slot"),
      maxOffTopicTurns: z.coerce.number().int().min(1, "At least 1").max(PLATFORM_LIMITS.maxOffTopicTurns, "The platform hands off after 3 at most"),
      maxUnclearTurns: z.coerce.number().int().min(1, "At least 1").max(PLATFORM_LIMITS.maxUnclearTurns, "The platform hands off after 3 at most"),
      escalateToVoice: z.boolean(),
      blockedPhrases: z
        .array(z.string().trim().min(2, "Phrases need at least 2 characters").max(60, "Keep phrases under 60 characters"))
        .max(PLATFORM_LIMITS.maxBlockedPhrases, `At most ${PLATFORM_LIMITS.maxBlockedPhrases} phrases`),
      templateOverrides: z.record(z.string(), z.record(z.string(), z.string())),
    })
    .superRefine((cfg, ctx) => {
      if (!Object.values(cfg.allowedActions).some(Boolean)) {
        ctx.addIssue({ code: "custom", path: ["allowedActions"], message: "Allow at least one fix, or every chat goes to the desk" });
      }
      const seen = new Set<string>();
      cfg.blockedPhrases.forEach((ph, i) => {
        const k = ph.toLowerCase();
        if (seen.has(k)) ctx.addIssue({ code: "custom", path: ["blockedPhrases", i], message: `“${ph}” is listed twice` });
        seen.add(k);
      });
      for (const [key, perLang] of Object.entries(cfg.templateOverrides)) {
        if (!(key in required)) {
          ctx.addIssue({ code: "custom", path: ["templateOverrides", key], message: `Unknown template “${key}”` });
          continue;
        }
        for (const [l, text] of Object.entries(perLang)) {
          if (!(LANGS as string[]).includes(l)) {
            ctx.addIssue({ code: "custom", path: ["templateOverrides", key, l], message: `Unknown language “${l}”` });
            continue;
          }
          for (const message of overrideIssues(text, required[key])) ctx.addIssue({ code: "custom", path: ["templateOverrides", key, l], message });
        }
      }
    })
    .transform((cfg) => ({
      ...cfg,
      // Store slots and languages in a stable order so diffs show real changes only.
      allowedSlots: SLOTS.filter((s) => cfg.allowedSlots.includes(s)),
      languages: LANGS.filter((l) => cfg.languages.includes(l)),
      blockedPhrases: cfg.blockedPhrases.map((p) => p.trim()).filter(Boolean),
      templateOverrides: Object.fromEntries(
        Object.entries(cfg.templateOverrides)
          .map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([, t]) => t.trim()).map(([l, t]) => [l, t.trim()]))] as const)
          .filter(([, v]) => Object.keys(v).length > 0),
      ),
    }));
}

export type FieldErrors = Record<string, string>;

/** Flattens zod issues into "path.to.field" → first message, for inline errors. */
export function fieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) {
    const k = i.path.map(String).join(".") || "_form";
    if (!(k in out)) out[k] = i.message;
  }
  return out;
}

// ------------------------------------------------------------------ diffs

export interface Change {
  path: string;
  before: string;
  after: string;
}

function flatten(v: unknown, prefix: string, out: Map<string, string>) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) flatten(val, prefix ? `${prefix}.${k}` : k, out);
    return;
  }
  out.set(prefix, Array.isArray(v) ? v.map(String).join(", ") : v === undefined || v === null ? "" : String(v));
}

/** Field-level differences between two configs; arrays compare as a whole, objects by leaf. */
export function diffConfigs(before: unknown, after: unknown): Change[] {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  flatten(before ?? {}, "", a);
  flatten(after ?? {}, "", b);
  const keys = [...new Set([...a.keys(), ...b.keys()])].sort();
  return keys.filter((k) => (a.get(k) ?? "") !== (b.get(k) ?? "")).map((k) => ({ path: k, before: a.get(k) ?? "", after: b.get(k) ?? "" }));
}

const FIELD_LABELS: Record<string, string> = {
  displayName: "Display name",
  tone: "Tone",
  replyStyle: "Reply style",
  languages: "Languages",
  reminderAfterMinutes: "Reminder after (min)",
  handoffAfterReminderMinutes: "Hand-off after reminder (min)",
  opsContact: "Support contact",
  reattemptWindowDays: "Re-attempt window (days)",
  allowedSlots: "Allowed slots",
  maxOffTopicTurns: "Max off-topic turns",
  maxUnclearTurns: "Max unclear turns",
  escalateToVoice: "Escalate to voice",
  blockedPhrases: "Blocked phrases",
};

export function changeLabel(path: string): string {
  if (path.startsWith("allowedActions.")) return `Allowed: ${path.split(".")[1].replace(/_/g, " ")}`;
  if (path.startsWith("templateOverrides.")) {
    const [, key, lang] = path.split(".");
    return `Template ${key} (${lang})`;
  }
  return FIELD_LABELS[path] ?? path;
}
