// Calendar rules for re-attempts, all in IST (Asia/Kolkata, UTC+5:30, no DST).
// Every function takes `now` explicitly so the engine never reads the wall clock.

import type { Slot } from "@/lib/tms/types";

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Re-attempts may be booked from today up to this many days ahead. */
export const MAX_DAY_OFFSET = 3;
export const SLOTS: Slot[] = ["morning", "afternoon", "evening"];
/** Minutes after IST midnight at which each slot ends. */
export const SLOT_END_MIN: Record<Slot, number> = { morning: 12 * 60, afternoon: 16 * 60, evening: 20 * 60 };

/**
 * Per-brand calendar rules (DIY fields in the brand config). A brand can only TIGHTEN the platform
 * limits: the window is clamped to 0..MAX_DAY_OFFSET and the slots to the platform's three.
 */
export interface DayRules {
  maxOffset: number;
  slots: Slot[];
}

export const DEFAULT_DAY_RULES: DayRules = { maxOffset: MAX_DAY_OFFSET, slots: SLOTS };

export function dayRulesFor(cfg: { reattemptWindowDays?: number; allowedSlots?: readonly string[] } | null | undefined): DayRules {
  const w = cfg?.reattemptWindowDays;
  const maxOffset = typeof w === "number" && Number.isFinite(w) ? Math.max(0, Math.min(MAX_DAY_OFFSET, Math.floor(w))) : MAX_DAY_OFFSET;
  const wanted = (cfg?.allowedSlots ?? []).filter((x): x is Slot => (SLOTS as string[]).includes(x));
  // An empty list is a misconfiguration, not "no deliveries": keep the platform slots.
  const slots = wanted.length ? SLOTS.filter((x) => wanted.includes(x)) : SLOTS;
  return { maxOffset, slots };
}

export interface IstDay {
  offset: number;
  iso: string; // YYYY-MM-DD
  weekday: number; // 0 = Sunday
  day: number;
  month: number; // 1-12
  year: number;
}

function istShift(now: Date): Date {
  return new Date(now.getTime() + IST_OFFSET_MS);
}

export function istMinutes(now: Date): number {
  const t = istShift(now);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

export function dayInfo(now: Date, offset: number): IstDay {
  const t = new Date(istShift(now).getTime() + offset * DAY_MS);
  return {
    offset,
    iso: t.toISOString().slice(0, 10),
    weekday: t.getUTCDay(),
    day: t.getUTCDate(),
    month: t.getUTCMonth() + 1,
    year: t.getUTCFullYear(),
  };
}

/**
 * Today's slot stops being offered this many minutes before it ends: a courier can't be routed to
 * a slot that is almost over (19:25 is too late for "evening, 4-8 PM"). One number, so ops can tune it.
 */
export const SLOT_LEAD_MIN = 90;

export function slotOpen(now: Date, offset: number, slot: Slot): boolean {
  if (offset > 0) return true;
  if (offset < 0) return false;
  return istMinutes(now) < SLOT_END_MIN[slot] - SLOT_LEAD_MIN;
}

export function openSlots(now: Date, offset: number, r: DayRules = DEFAULT_DAY_RULES): Slot[] {
  if (offset < 0 || offset > r.maxOffset || dayInfo(now, offset).weekday === 0) return [];
  return r.slots.filter((s) => slotOpen(now, offset, s));
}

export function isBookable(now: Date, offset: number, slot: Slot, r: DayRules = DEFAULT_DAY_RULES): boolean {
  return openSlots(now, offset, r).includes(slot);
}

/** Offsets in the window that still have at least one open slot. */
export function allowedOffsets(now: Date, r: DayRules = DEFAULT_DAY_RULES): number[] {
  const out: number[] = [];
  for (let o = 0; o <= r.maxOffset; o++) if (openSlots(now, o, r).length > 0) out.push(o);
  return out;
}

export function windowHasSunday(now: Date, r: DayRules = DEFAULT_DAY_RULES): boolean {
  for (let o = 0; o <= r.maxOffset; o++) if (dayInfo(now, o).weekday === 0) return true;
  return false;
}

export type DayProblem = "sunday" | "beyond_window" | "slot_passed" | "past_date" | "day_full" | "slot_not_offered";

export type SlotResolution =
  | { ok: true; offset: number; slot: Slot | null }
  | { ok: false; problem: DayProblem; suggestion: { offset: number; slot: Slot | null } | null };

function fits(now: Date, offset: number, slot: Slot | null, r: DayRules): boolean {
  return slot ? isBookable(now, offset, slot, r) : openSlots(now, offset, r).length > 0;
}

function firstFrom(now: Date, start: number, slot: Slot | null, r: DayRules): number | null {
  for (let o = Math.max(0, start); o <= r.maxOffset; o++) if (fits(now, o, slot, r)) return o;
  return null;
}

function lastUpTo(now: Date, end: number, slot: Slot | null, r: DayRules): number | null {
  for (let o = Math.min(r.maxOffset, end); o >= 0; o--) if (fits(now, o, slot, r)) return o;
  return null;
}

/**
 * Checks a requested day (and optional slot) against the business rules and, when it breaks one,
 * proposes the nearest allowed day. The slot is kept when the proposed day can take it; otherwise
 * the suggestion carries no slot and the caller asks for one.
 */
export function resolveRequest(now: Date, offset: number, slot: Slot | null, r: DayRules = DEFAULT_DAY_RULES): SlotResolution {
  // A slot this brand does not offer: keep the day (or its nearest valid one) and let the customer
  // pick from the offered slots; with a single offered slot, propose it directly.
  if (slot && !r.slots.includes(slot)) {
    const base = resolveRequest(now, offset, null, r);
    const off = base.ok ? base.offset : (base.suggestion?.offset ?? null);
    if (off === null) return { ok: false, problem: "slot_not_offered", suggestion: null };
    const open = openSlots(now, off, r);
    return { ok: false, problem: "slot_not_offered", suggestion: { offset: off, slot: open.length === 1 ? open[0] : null } };
  }
  if (offset >= 0 && offset <= r.maxOffset && fits(now, offset, slot, r)) return { ok: true, offset, slot };

  let problem: DayProblem;
  let candidate: number | null;
  if (offset < 0) {
    problem = "past_date";
    candidate = firstFrom(now, 0, slot, r);
  } else if (offset > r.maxOffset) {
    problem = "beyond_window";
    candidate = lastUpTo(now, r.maxOffset, slot, r);
  } else if (dayInfo(now, offset).weekday === 0) {
    problem = "sunday";
    // Prefer the day after (the customer said they are busy until then), else the day before.
    candidate = fits(now, offset + 1, slot, r) && offset + 1 <= r.maxOffset ? offset + 1 : lastUpTo(now, offset - 1, slot, r);
  } else {
    // Today, but the slot (or every slot) is over: move to the next valid day.
    problem = slot ? "slot_passed" : "day_full";
    candidate = firstFrom(now, offset + 1, slot, r);
  }
  if (candidate === null) {
    // No day in the window takes this slot; fall back to the nearest day with any slot.
    const any = problem === "beyond_window" ? lastUpTo(now, r.maxOffset, null, r) : firstFrom(now, 0, null, r);
    return { ok: false, problem, suggestion: any === null ? null : { offset: any, slot: null } };
  }
  return { ok: false, problem, suggestion: { offset: candidate, slot } };
}

/** Days between today (IST) and the next calendar date with this day (and month, if given). */
export function offsetForDate(now: Date, day: number, month: number | null): number | null {
  const today = dayInfo(now, 0);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  if (month === null) {
    for (let add = 0; add < 3; add++) {
      const d = new Date(Date.UTC(today.year, today.month - 1 + add, day));
      if (d.getUTCDate() !== day) continue; // e.g. the 31st in a 30-day month
      const diff = Math.round((d.getTime() - todayUtc) / DAY_MS);
      // A day number a few days back is a past date; further back means next month's.
      if (diff >= -3) return diff;
    }
    return null;
  }
  let d = new Date(Date.UTC(today.year, month - 1, day));
  if (d.getUTCDate() !== day) return null;
  let diff = Math.round((d.getTime() - todayUtc) / DAY_MS);
  if (diff < -180) {
    d = new Date(Date.UTC(today.year + 1, month - 1, day));
    diff = Math.round((d.getTime() - todayUtc) / DAY_MS);
  }
  return diff;
}

export function offsetForWeekday(now: Date, weekday: number, next: boolean): number {
  const today = dayInfo(now, 0).weekday;
  const diff = (weekday - today + 7) % 7;
  return diff === 0 && next ? 7 : diff;
}
