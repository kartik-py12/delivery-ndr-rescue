// Pure presentation helpers shared by server pages, client components and API routes.

export const REASONS = [
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED",
  "COD_NOT_READY",
] as const;

export const REASON_LABELS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Future delivery",
  CUSTOMER_REFUSED: "Refused",
  COD_NOT_READY: "COD not ready",
};

export const LANGUAGES = ["en", "hi", "hinglish", "ta"] as const;
export const LANGUAGE_LABELS: Record<string, string> = { en: "EN", hi: "HI", hinglish: "HINGLISH", ta: "TA" };
export const LANGUAGE_NAMES: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil" };

export const STATUSES = ["active", "awaiting_confirmation", "resolved", "handed_off", "closed", "opted_out", "no_reply"] as const;
export const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  awaiting_confirmation: "Confirming",
  resolved: "Resolved",
  handed_off: "Handed off",
  closed: "Closed",
  opted_out: "Opted out",
  no_reply: "No reply",
};

export const OUTCOMES = ["reattempt", "address_update", "prepaid", "rto", "opt_out", "close_politely", "no_reply"] as const;
export const OUTCOME_LABELS: Record<string, string> = {
  reattempt: "Re-attempt booked",
  address_update: "Address fixed",
  prepaid: "Switched to prepaid",
  rto: "Return (RTO)",
  opt_out: "Opted out",
  close_politely: "Closed politely",
  no_reply: "No reply",
};
export const RESCUED_OUTCOMES = ["reattempt", "address_update", "prepaid"] as const;

export const SOURCES = ["live", "demo", "eval"] as const;

/** Semantic tones: accent = in progress, ok = rescued / succeeded, warn = needs a human, bad = RTO / failed / opted out. */
export type Tone = "neutral" | "accent" | "ok" | "warn" | "bad";

export function statusTone(status: string): Tone {
  switch (status) {
    case "active":
    case "awaiting_confirmation":
      return "accent";
    case "resolved":
      return "ok";
    case "handed_off":
      return "warn";
    case "opted_out":
      return "bad";
    default:
      return "neutral";
  }
}

export function outcomeTone(outcome: string | null | undefined): Tone {
  if (!outcome) return "neutral";
  if ((RESCUED_OUTCOMES as readonly string[]).includes(outcome)) return "ok";
  if (outcome === "rto" || outcome === "opt_out") return "bad";
  if (outcome === "handed_off") return "warn";
  return "neutral";
}

/** "DLV12344521" -> "…4521": enough for the desk to say an AWB out loud. */
export function awbTail(awb: string | null | undefined): string {
  if (!awb) return "—";
  return `…${awb.slice(-4)}`;
}

export function label(map: Record<string, string>, key: string | null | undefined, fallback = "—"): string {
  if (!key) return fallback;
  return map[key] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** 9876543521 -> 98•••••521. Keeps just enough for the desk to match a caller, never the full number. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  const digits = phone.replace(/\D/g, "");
  const local = digits.length > 10 ? digits.slice(-10) : digits;
  if (local.length < 6) return "•".repeat(Math.max(local.length, 3));
  return `${local.slice(0, 2)}${"•".repeat(local.length - 5)}${local.slice(-3)}`;
}

export function firstName(name: string | null | undefined): string {
  if (!name) return "Customer";
  const first = name.trim().split(/\s+/)[0];
  return first || "Customer";
}

export function formatInr(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-IN");
}

/** Seconds -> "45s", "12m", "1h 05m", "2d 3h". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—";
  const diff = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (diff < 45) return "just now";
  return `${formatDuration(diff)} ago`;
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function ratio(num: number, den: number): number | null {
  return den > 0 ? num / den : null;
}

/** Scripts that need the Noto fallbacks; lets bubbles pick a slightly larger line-height. */
export function detectScript(text: string): "devanagari" | "tamil" | "latin" {
  if (/[\u0900-\u097F]/.test(text)) return "devanagari";
  if (/[\u0B80-\u0BFF]/.test(text)) return "tamil";
  return "latin";
}

export function displayName(user: string | null | undefined): string {
  return user ? user.charAt(0).toUpperCase() + user.slice(1) : "";
}

export const IST = "Asia/Kolkata";

/** Desk works in IST; formatting with a fixed zone also keeps server and client renders identical. */
export function formatClock(iso: string | null | undefined, seconds = false): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: false, timeZone: IST });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: IST });
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: IST });
}

/** "+340ms", "+2.4s", "+3m" between consecutive timeline events. */
export function formatDelta(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `+${Math.round(ms)}ms`;
  if (ms < 60_000) return `+${(ms / 1000).toFixed(1)}s`;
  return `+${formatDuration(ms / 1000)}`;
}

/** Full IST timestamp with seconds for audit views: "24 Dec, 14:03:07". */
export function formatStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: IST });
}

/** Compact counts for tight tiles: 1,284 -> "1,284"; 12,900 -> "12.9K". */
export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 10_000) return value.toLocaleString("en-IN");
  return Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}
