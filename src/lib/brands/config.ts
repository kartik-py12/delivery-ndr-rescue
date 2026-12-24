// Per-brand configuration (G2): tone, allowed actions, languages, reminder timing.
// Stored in brand_configs.config (JSONB); DEFAULT_BRAND_CONFIG fills anything a brand leaves out.

export type Lang = "en" | "hi" | "hinglish" | "ta";
export type Tone = "friendly" | "formal";
export type AgentActionKind = "reattempt" | "address_update" | "prepaid" | "rto";

export interface BrandConfig {
  brand: string;
  displayName: string;
  tone: Tone;
  allowedActions: Record<AgentActionKind, boolean>;
  languages: Lang[]; // languages the bot may reply in; others fall back to English
  reminderAfterMinutes: number; // one reminder after this much silence, then hand to ops
  handoffAfterReminderMinutes: number;
  opsContact: string; // shown to customers when we close or hand off
}

export const DEFAULT_BRAND_CONFIG: Omit<BrandConfig, "brand" | "displayName"> = {
  tone: "friendly",
  allowedActions: { reattempt: true, address_update: true, prepaid: true, rto: true },
  languages: ["en", "hi", "hinglish", "ta"],
  reminderAfterMinutes: 30,
  handoffAfterReminderMinutes: 60,
  opsContact: "Dellivery support, 1800-123-4567",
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
