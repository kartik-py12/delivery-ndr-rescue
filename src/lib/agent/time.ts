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

export function slotOpen(now: Date, offset: number, slot: Slot): boolean {
  if (offset > 0) return true;
  if (offset < 0) return false;
  return istMinutes(now) < SLOT_END_MIN[slot];
}

export function openSlots(now: Date, offset: number): Slot[] {
  if (offset < 0 || offset > MAX_DAY_OFFSET || dayInfo(now, offset).weekday === 0) return [];
  return SLOTS.filter((s) => slotOpen(now, offset, s));
}

export function isBookable(now: Date, offset: number, slot: Slot): boolean {
  return openSlots(now, offset).includes(slot);
}

/** Offsets in the window that still have at least one open slot. */
export function allowedOffsets(now: Date): number[] {
  const out: number[] = [];
  for (let o = 0; o <= MAX_DAY_OFFSET; o++) if (openSlots(now, o).length > 0) out.push(o);
  return out;
}

export function windowHasSunday(now: Date): boolean {
  for (let o = 0; o <= MAX_DAY_OFFSET; o++) if (dayInfo(now, o).weekday === 0) return true;
  return false;
}

export type DayProblem = "sunday" | "beyond_window" | "slot_passed" | "past_date" | "day_full";

export type SlotResolution =
  | { ok: true; offset: number; slot: Slot | null }
  | { ok: false; problem: DayProblem; suggestion: { offset: number; slot: Slot | null } | null };

function fits(now: Date, offset: number, slot: Slot | null): boolean {
  return slot ? isBookable(now, offset, slot) : openSlots(now, offset).length > 0;
}

function firstFrom(now: Date, start: number, slot: Slot | null): number | null {
  for (let o = Math.max(0, start); o <= MAX_DAY_OFFSET; o++) if (fits(now, o, slot)) return o;
  return null;
}

function lastUpTo(now: Date, end: number, slot: Slot | null): number | null {
  for (let o = Math.min(MAX_DAY_OFFSET, end); o >= 0; o--) if (fits(now, o, slot)) return o;
  return null;
}

/**
 * Checks a requested day (and optional slot) against the business rules and, when it breaks one,
 * proposes the nearest allowed day. The slot is kept when the proposed day can take it; otherwise
 * the suggestion carries no slot and the caller asks for one.
 */
export function resolveRequest(now: Date, offset: number, slot: Slot | null): SlotResolution {
  if (offset >= 0 && offset <= MAX_DAY_OFFSET && fits(now, offset, slot)) return { ok: true, offset, slot };

  let problem: DayProblem;
  let candidate: number | null;
  if (offset < 0) {
    problem = "past_date";
    candidate = firstFrom(now, 0, slot);
  } else if (offset > MAX_DAY_OFFSET) {
    problem = "beyond_window";
    candidate = lastUpTo(now, MAX_DAY_OFFSET, slot);
  } else if (dayInfo(now, offset).weekday === 0) {
    problem = "sunday";
    // Prefer the day after (the customer said they are busy until then), else the day before.
    candidate = fits(now, offset + 1, slot) && offset + 1 <= MAX_DAY_OFFSET ? offset + 1 : lastUpTo(now, offset - 1, slot);
  } else {
    // Today, but the slot (or every slot) is over: move to the next valid day.
    problem = slot ? "slot_passed" : "day_full";
    candidate = firstFrom(now, offset + 1, slot);
  }
  if (candidate === null) {
    // No day in the window takes this slot; fall back to the nearest day with any slot.
    const any = problem === "beyond_window" ? lastUpTo(now, MAX_DAY_OFFSET, null) : firstFrom(now, 0, null);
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
