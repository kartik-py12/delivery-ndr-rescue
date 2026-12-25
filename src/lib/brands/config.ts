// Per-brand configuration (G2): tone, allowed actions, languages, reminder timing.
// Stored in brand_configs.config (JSONB); DEFAULT_BRAND_CONFIG fills anything a brand leaves out.

export type Lang = "en" | "hi" | "hinglish" | "ta";
export type Tone = "friendly" | "formal";
/** conversational: the model words each reply (checked, template fallback); guided: fixed templates only. */
export type ReplyStyle = "conversational" | "guided";
export type AgentActionKind = "reattempt" | "address_update" | "prepaid" | "rto";

export interface BrandConfig {
  brand: string;
  displayName: string;
  tone: Tone;
  replyStyle: ReplyStyle;
  allowedActions: Record<AgentActionKind, boolean>;
  languages: Lang[]; // languages the bot may reply in; others fall back to English
  reminderAfterMinutes: number; // one reminder after this much silence, then hand to ops
  handoffAfterReminderMinutes: number;
  opsContact: string; // shown to customers when we close or hand off

  // DIY rules (edited per brand in the ops console; validated so a brand can only tighten, never
  // loosen, the platform guardrails: STOP, PII masking, no promises, TMS date limits).
  reattemptWindowDays: number; // 0..3; the TMS hard limit is 3
  allowedSlots: ("morning" | "afternoon" | "evening")[];
  maxOffTopicTurns: number; // hand to ops after this many off-topic turns in a row
  maxUnclearTurns: number; // hand to ops after this many turns the bot could not read
  escalateToVoice: boolean; // after the reminder, offer an outbound voice call before hand-off
  blockedPhrases: string[]; // customer phrases that always route to a human (e.g. "legal notice")
  /** Per-template, per-language text overrides. Placeholders like {name}, {brand}, {day}, {slot}. */
  templateOverrides: Record<string, Partial<Record<Lang, string>>>;
}

export const DEFAULT_BRAND_CONFIG: Omit<BrandConfig, "brand" | "displayName"> = {
  tone: "friendly",
  replyStyle: "conversational",
  allowedActions: { reattempt: true, address_update: true, prepaid: true, rto: true },
  languages: ["en", "hi", "hinglish", "ta"],
  reminderAfterMinutes: 30,
  handoffAfterReminderMinutes: 60,
  // No made-up phone number: until a brand sets its real contact in Rules, point to this chat, where a person picks up.
  opsContact: "Dellivery support, right here in this chat",
  reattemptWindowDays: 3,
  allowedSlots: ["morning", "afternoon", "evening"],
  maxOffTopicTurns: 3,
  maxUnclearTurns: 3,
  escalateToVoice: true,
  blockedPhrases: [],
  templateOverrides: {},
};

export const KNOWN_BRANDS = [
  "The Souled Store",
  "Bombay Shaving Co",
  "boAt",
  "Lenskart Lite",
  "Sugar Cosmetics",
  "Snitch",
  "Wakefit",
  "Plum",
  "Mamaearth",
  "Bewakoof",
];

export function resolveBrandConfig(brand: string, stored?: Partial<BrandConfig> | null): BrandConfig {
  return {
    brand,
    displayName: stored?.displayName ?? brand,
    ...DEFAULT_BRAND_CONFIG,
    ...(stored ?? {}),
    allowedActions: { ...DEFAULT_BRAND_CONFIG.allowedActions, ...(stored?.allowedActions ?? {}) },
  } as BrandConfig;
}
