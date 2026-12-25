// The NDR rescue conversation engine: a deterministic state machine that collects ONE structured
// outcome, reads it back, and only writes to the TMS after an explicit "yes". Understanding is
// rules-first and, when an LLM is configured, LLM-primary for meaning (NLU_MODE, see arbitrate.ts);
// the model only ever sees masked text. Replies are vetted templates, optionally reworded by the
// model (compose.ts) and checked against them.

import type { Lang } from "@/lib/brands/config";
import type { Slot } from "@/lib/tms/types";
import { maskPii } from "@/lib/pii/mask";
import { arbitrate, mergeHybrid } from "./arbitrate";
import { checkComposed, maskDraft, unmaskDraft, VOICE_COMPOSE_TIMEOUT_MS, voiceWantsCompose } from "./compose";
import { findForbiddenPromises } from "./guard";
import { applyOverride, type OverrideVars, type TemplateKey } from "./overrides";
import { applyCorrection, hasHouseNumber, isAddressish, isCompleteLine1, understand, type DayRef, type Understanding } from "./nlu";
import { isBareHmm, isStrongHedge, type Refusal } from "./nlu/intents";
import { asksBookingAgain, isSignOff, languageAck, requestedLanguage, requestGranted, shouldSwitchLanguage } from "./nlu/language-switch";
import * as T from "./templates";
import { allowedOffsets, dayInfo, dayRulesFor, offsetForDate, offsetForWeekday, openSlots, resolveRequest, type DayRules } from "./time";
import { latinTokens } from "./nlu/text";
import type {
  AgentContext,
  AgentPorts,
  AgentState,
  Decision,
  Goal,
  LlmUnderstandInput,
  LlmUnderstanding,
  NluMode,
  OpenQuestion,
  Outcome,
  PendingAction,
  StartResult,
  TurnResult,
} from "./types";

const LANGS: Lang[] = ["en", "hi", "hinglish", "ta"];
const DEFAULT_MAX_OFF_TOPIC = 3;
const DEFAULT_MAX_UNCLEAR = 3;
/** Engine-side cap on one understanding call; the understander's own budget is 6 s. */
const DEFAULT_LLM_TIMEOUT_MS = 6500;
const ADDRESS_WORD = /\b(address|addr|adress|pata)\b|पता|முகவரி/iu;
const NO_CASH = /\b(no cash|don'?t have (the )?cash|did ?n'?o?t have (the )?cash|didn'?t have cash|cash (nahi|nhi|nahin)|paise (nahi|nhi))\b|नकद\s*नहीं|पैसे\s*नहीं|कैश\s*नहीं|பணம்\s*இல்லை|காசு\s*இல்லை/iu;

// ---------------------------------------------------------------- helpers

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function brandLangs(ctx: AgentContext): Lang[] {
  const l = (ctx.brandConfig.languages ?? []).filter((x) => LANGS.includes(x));
  return l.length ? l : ["en"];
}

function normalizePreferred(pref: string | null): Lang | null {
  if (!pref) return null;
  const p = pref.toLowerCase().trim();
  if (p === "hinglish") return "hinglish";
  const two = p.slice(0, 2);
  if (two === "hi") return "hi";
  if (two === "ta") return "ta";
  if (two === "en") return "en";
  return null;
}

/** The language to reply in: the detected one if the brand allows it, else English (or the brand's first). */
function allowedLang(ctx: AgentContext, lang: Lang): Lang {
  const langs = brandLangs(ctx);
  if (langs.includes(lang)) return lang;
  // Hinglish and Hindi are the same language in two scripts: fall back to the one allowed.
  if (lang === "hinglish" && langs.includes("hi")) return "hi";
  if (lang === "hi" && langs.includes("hinglish")) return "hinglish";
  return langs.includes("en") ? "en" : langs[0];
}

function allowed(ctx: AgentContext, action: Goal): boolean {
  const a = ctx.brandConfig.allowedActions;
  if (action === "address_update") return a.address_update !== false;
  return a[action] !== false;
}

function persona(ctx: AgentContext, lang: Lang): T.Persona {
  // First name only, never the full name.
  const name = (ctx.customerFirstName || "").trim().split(/\s+/)[0] || "";
  return {
    lang,
    tone: ctx.brandConfig.tone ?? "friendly",
    name,
    item: ctx.itemName || "order",
    brand: ctx.brandConfig.displayName || ctx.brand,
    awb4: (ctx.awb || "").slice(-4),
    amount: ctx.codAmount,
    ops: ctx.brandConfig.opsContact,
  };
}

/** The brand's calendar rules (DIY: reattemptWindowDays, allowedSlots), clamped to the platform's. */
function rules(ctx: AgentContext): DayRules {
  return dayRulesFor(ctx.brandConfig);
}

function limit(v: number | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.floor(v) : fallback;
}

const onCall = (ctx: AgentContext): boolean => ctx.channel === "voice";

/** The slot names to offer: with clock times in chat, bare on a call. */
function slotList(ctx: AgentContext, slots: Slot[], lang: Lang): string {
  return T.slotsList(slots, lang, onCall(ctx));
}

/** Ask for the missing address pieces; on a call, only the first one (one detail at a time). */
function askPieces(ctx: AgentContext, lang: Lang, missing: T.AddressPiece[], fresh: boolean): string {
  return T.askAddressPieces(lang, onCall(ctx) && missing.length > 1 ? missing.slice(0, 1) : missing, fresh);
}

function slotMenu(ctx: AgentContext, lang: Lang): T.SlotMenu {
  const r = rules(ctx);
  const offs = allowedOffsets(ctx.now, r);
  const voice = onCall(ctx);
  if (offs.length === 0) return { from: "", to: "", sunday: false, slots: slotList(ctx, r.slots, lang), voice };
  const first = offs[0];
  const last = offs[offs.length - 1];
  let sunday = false;
  // Mention Sundays whenever one falls inside the booking window, so a missing Sunday is explained.
  for (let o = 0; o <= r.maxOffset; o++) if (dayInfo(ctx.now, o).weekday === 0) sunday = true;
  const slots = first === last ? openSlots(ctx.now, first, r) : r.slots;
  return { from: T.shortDay(ctx.now, first, lang), to: T.shortDay(ctx.now, last, lang), sunday, slots: slotList(ctx, slots, lang), voice };
}

function dayRefToOffset(ctx: AgentContext, ref: DayRef): number | null {
  switch (ref.kind) {
    case "offset":
      return ref.offset;
    case "weekday":
      return offsetForWeekday(ctx.now, ref.weekday, ref.next);
    case "date":
      return offsetForDate(ctx.now, ref.day, ref.month);
  }
}

function actionable(u: Understanding): boolean {
  return !!(u.day || u.slot || u.asap || u.prepaid || u.refusal || (u.address && (isAddressish(u.address.line1) || u.address.pincode)));
}

/** Words in a message, in any script (a long story with a stray "haan" is not a yes to a read-back). */
function wordCount(text: string): number {
  return latinTokens(text).length + (text.match(/[\u0900-\u0BFF]+/gu) ?? []).length;
}

/** A short hash of a question's text: enough to tell "the same words again", with no text kept in the state. */
function askKey(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const SLOT_QUESTIONS: OpenQuestion[] = ["slot", "time_for_day", "day_for_slot"];

/** The first bookable slot: on `day` when it has one, else the first day in the window; `slot` narrows it. */
function earliestSlot(ctx: AgentContext, day?: number, slot?: Slot): { offset: number; slot: Slot } | null {
  const r = rules(ctx);
  const fit = (o: number) => openSlots(ctx.now, o, r).find((x) => !slot || x === slot);
  if (day !== undefined && day >= 0 && day <= r.maxOffset) {
    const x = fit(day);
    if (x) return { offset: day, slot: x };
  }
  for (let o = 0; o <= r.maxOffset; o++) {
    const x = fit(o);
    if (x) return { offset: o, slot: x };
  }
  return null;
}

function initialState(lang: Lang): AgentState {
  return {
    version: 1,
    phase: "new",
    lang,
    goal: null,
    openQuestion: "none",
    draft: {},
    counters: { offTopic: 0, unclear: 0, noPromise: 0, turns: 0 },
    refusalChecked: false,
    reminderSent: false,
    writeDone: false,
    rejectedPincodes: [],
    checkedPincodes: {},
  };
}

const TERMINAL = new Set(["done", "handed_off", "opted_out", "closed"]);

// ---------------------------------------------------------------- turn accumulator

/** "Wait", "hold on", "I was talking to someone else", "ruko", "ek minute": not a go-ahead. */
const HESITATION =
  /\b(wait|hold on|hang on|one (sec|second|minute)|just a (sec|second|minute)|talking (to|with) (someone|somebody)|not (talking to|you)|ruko|ruk(o|iye|jao)|ek (minute|min|second|sec)|thoda ruk|abhi nahi|(one|a) moment|thehro|thehriye|theher(o|iye)|zara ruk\w*)\b|रुको|रुकिए|ठहरो|ठहरिए|ज़रा\s*रुक|एक (मिनट|सेकंड|पल)|இருங்க|ஒரு நிமிஷம்|பொறுங்க/iu;

/** "What time is evening?", "shaam matlab kitne baje?", "எத்தனை மணிக்கு?": a question about the slot's window. */
const SLOT_WINDOW_Q =
  /\bwhat\s+time\b|\bexact(ly)?\s+time\b|\bwhat\s+(does|do|is)\s+(the\s+)?(morning|afternoon|evening)\s+mean|\b(morning|afternoon|evening|subah|dopahar|shaam|sham)\s+(means|matlab|ka\s+matlab)\b|\bkitne\s+baje\b|कितने\s*बजे|எத்தனை\s*மணி|எந்த\s*நேரம்/iu;

class Turn {
  replies: string[] = [];
  /** The template replies, kept when the model rewords them. */
  templates?: string[];
  decisions: Decision[] = [];
  outcome?: Outcome;
  handoff?: { reason: string };
  /** The customer's raw message this turn (server-side only; never sent to the LLM). */
  raw = "";
  /** The customer hedged this turn ("hmm sochta hu"): no TMS write may happen in this turn. */
  hedge = false;
  /** The customer complained this turn. */
  complaint = false;
  /** ...and an apology was already given earlier in the conversation. */
  repeatComplaint = false;
  /** The turn's replies may be reworded by the model (not for STOP, abuse closes or hand-offs before reading). */
  composable = false;
  /** The question the previous turn asked (askKey), to avoid asking it again in the same words. */
  prevAsk?: string;
  /** A mild insult was let through this turn: its restated question is not "sorry, I didn't get that". */
  abuseTolerated = false;
  /** The previous turn ended on the read-back now pending (a yes this turn may write). */
  readBackLive = false;
  /** This turn's replies (re)state the read-back of the pending action. */
  readBackShown = false;

  constructor(
    readonly ctx: AgentContext,
    readonly s: AgentState,
  ) {}

  get lang(): Lang {
    return this.s.lang;
  }

  get p(): T.Persona {
    return persona(this.ctx, this.s.lang);
  }

  decide(type: string, detail: Record<string, unknown> = {}): void {
    this.decisions.push({ type, detail });
  }

  /** Every outgoing reply passes the tone filter and the forbidden-promise guard. */
  say(text: string): void {
    const out = T.applyTone(text, this.p.tone);
    const bad = findForbiddenPromises(out);
    if (bad.length) {
      this.decide("guard_blocked", { matches: bad });
      this.replies.push(T.applyTone(T.handoffGeneric(this.lang, this.p.ops), this.p.tone));
      return;
    }
    this.replies.push(out);
  }

  /** A template, or the brand's override of it when the override is valid (see overrides.ts). */
  tpl(key: TemplateKey, fallback: string, vars: OverrideVars = {}): string {
    const p = this.p;
    const all: OverrideVars = { name: p.name, brand: p.brand, item: p.item, amount: String(p.amount), ops: p.ops, ...vars };
    const r = applyOverride(this.ctx.brandConfig, key, this.lang, all, fallback);
    if (r.used) this.decide("template_override_used", { key, lang: this.lang });
    else if (r.rejected) this.decide("template_override_rejected", { key, lang: this.lang, reason: r.rejected });
    return r.text;
  }

  /**
   * Asks `text` (which holds the bare question `core`, maybe after a lead-in). When `core` is the very
   * question the previous turn asked, it is never repeated word for word: a day/time question becomes
   * the earliest-slot offer, a read-back gets other words.
   */
  ask(q: OpenQuestion, text: string, core: string = text): void {
    if (this.prevAsk && askKey(core) === this.prevAsk) {
      const alt = rephrase(this, q);
      if (alt) {
        text = text.includes(core) ? text.replace(core, alt.core) : `${text} ${alt.core}`;
        core = alt.core;
        q = alt.q;
      }
    }
    this.s.openQuestion = q;
    if (q === "confirm" && this.s.pending) {
      this.readBackShown = true;
      // On the record, so the desk (and the persona harness) can see which read-back a yes answered.
      const p = this.s.pending;
      if (!this.decisions.some((d) => d.type === "confirmation_requested" && JSON.stringify(d.detail.action) === JSON.stringify(p))) this.decide("readback_restated", { action: p });
    }
    // Only a restated read-back keeps us waiting for a yes; any other question means we're collecting again.
    if (q !== "confirm" || !this.s.pending) this.s.phase = "collecting";
    this.s.lastAsk = askKey(core);
    this.say(text);
  }

  result(): TurnResult {
    const r: TurnResult = { state: this.s, replies: this.replies, decisions: this.decisions };
    if (this.templates) r.templates = this.templates;
    if (this.outcome) r.outcome = this.outcome;
    if (this.handoff) r.handoff = this.handoff;
    return r;
  }
}

// ---------------------------------------------------------------- question restatement

function missingAddressPieces(s: AgentState): T.AddressPiece[] {
  const d = s.draft;
  const missing: T.AddressPiece[] = [];
  if (!isCompleteLine1(d.line1)) missing.push("line1");
  if (d.landmark === undefined && !d.landmarkAsked) missing.push("landmark");
  if (d.pincode === undefined) missing.push("pincode");
  return missing;
}

function confirmationText(t: Turn, p: PendingAction): string {
  const { ctx, lang } = t;
  switch (p.type) {
    case "reattempt": {
      const day = T.dayLabel(ctx.now, p.dayOffset, lang);
      const slot = T.slotLabel(p.slot, lang);
      return t.tpl("confirm_reattempt", T.confirmReattempt(lang, day, slot), { day, slot });
    }
    case "address_update":
      return T.confirmAddress(lang, p);
    case "prepaid":
      return t.tpl("confirm_prepaid", T.confirmPrepaid(t.p));
    case "rto":
      return t.tpl("confirm_rto", T.confirmRto(t.p));
  }
}

function questionText(t: Turn): string {
  const { ctx, s, lang } = t;
  const canReturn = allowed(ctx, "rto");
  const canReattempt = allowed(ctx, "reattempt");
  switch (s.openQuestion) {
    case "time_for_day":
      if (s.draft.dayOffset !== undefined) {
        const slots = openSlots(ctx.now, s.draft.dayOffset, rules(ctx));
        if (slots.length) return T.askTimeForDay(lang, T.dayLabel(ctx.now, s.draft.dayOffset, lang), slotList(ctx, slots, lang));
      }
      return T.askSlot(lang, slotMenu(ctx, lang));
    case "day_for_slot":
      return s.draft.slot ? T.askDayForSlot(lang, T.slotLabel(s.draft.slot, lang), slotMenu(ctx, lang)) : T.askSlot(lang, slotMenu(ctx, lang));
    case "address": {
      const missing = missingAddressPieces(s);
      return askPieces(ctx, lang, missing.length ? missing : ["line1", "landmark", "pincode"], missing.length === 3 || missing.length === 0);
    }
    case "pincode":
    case "pincode_or_return":
      return T.askPincodeOnly(lang);
    case "still_want":
      return T.askStillWant(t.p, canReturn);
    case "prepaid_or_slot":
      return T.askPrepaidOrSlot(lang);
    case "reattempt_or_return":
      return T.askReattemptOrReturn(t.p, canReturn, canReattempt);
    case "confirm":
      return s.pending ? confirmationText(t, s.pending) : T.askSlot(lang, slotMenu(ctx, lang));
    case "change_what":
      return s.goal === "address_update" ? T.askAddressChange(lang) : T.askSlot(lang, slotMenu(ctx, lang));
    case "slot":
    case "none":
    default:
      if (s.goal === "address_update") return askPieces(ctx, lang, missingAddressPieces(s), true);
      return T.askSlot(lang, slotMenu(ctx, lang));
  }
}

/**
 * The question the conversation is waiting on, worded for this context's channel. A call that picks
 * up mid-chat asks this instead of reading out the last chat message.
 */
export function openQuestionText(ctx: AgentContext, state: AgentState): string {
  return T.applyTone(questionText(new Turn(ctx, structuredClone(state))), persona(ctx, state.lang).tone);
}

// ---------------------------------------------------------------- terminal moves

async function doOptOut(t: Turn, ports: AgentPorts): Promise<void> {
  let ok = false;
  try {
    ok = (await ports.optOut()).ok;
  } catch {
    ok = false; // the service retries the TMS opt-out; locally we stop messaging regardless
  }
  t.s.phase = "opted_out";
  t.s.outcome = "opt_out";
  t.s.pending = undefined;
  t.outcome = "opt_out";
  t.decide("opted_out", { tmsAcknowledged: ok });
  t.say(t.tpl("opt_out_confirm", T.optOutConfirm(t.lang)));
}

function closeAbuse(t: Turn): void {
  t.s.phase = "closed";
  t.s.outcome = "close_politely";
  t.s.handoffReason = "abuse";
  t.s.pending = undefined;
  t.outcome = "close_politely";
  t.handoff = { reason: "abuse" };
  t.decide("closed_abuse", {});
  t.say(t.tpl("abuse_close", T.abuseClose(t.lang, t.p.ops)));
}

function handOff(t: Turn, reason: string, text: string | null): void {
  t.s.phase = "handed_off";
  t.s.handoffReason = reason;
  if (!t.s.writeDone) t.s.outcome = "handed_off";
  t.outcome = "handed_off";
  t.handoff = { reason };
  t.decide("handoff", { reason });
  if (text) t.say(text);
}

// ---------------------------------------------------------------- goals

function propose(t: Turn, p: PendingAction, text: string, core: string = text): void {
  t.s.pending = p;
  t.s.phase = "awaiting_confirmation";
  t.s.openQuestion = "confirm";
  if (t.prevAsk && askKey(core) === t.prevAsk && p.type === "reattempt") {
    const again = confirmAgainText(t, p);
    text = text.includes(core) ? text.replace(core, again) : again;
    core = again;
  }
  t.s.lastAsk = askKey(core);
  t.readBackShown = true;
  t.decide("confirmation_requested", { action: p });
  t.say(text);
}

function isEarliest(t: Turn, p: { dayOffset: number; slot: Slot }): boolean {
  const e = earliestSlot(t.ctx);
  return !!e && e.offset === p.dayOffset && e.slot === p.slot;
}

function confirmEarliestText(t: Turn, offset: number, slot: Slot): string {
  return T.confirmEarliest(t.lang, T.dayLabel(t.ctx.now, offset, t.lang), T.slotLabel(slot, t.lang, onCall(t.ctx)), onCall(t.ctx));
}

function confirmAgainText(t: Turn, p: Extract<PendingAction, { type: "reattempt" }>): string {
  return T.confirmAgain(t.lang, T.dayLabel(t.ctx.now, p.dayOffset, t.lang), T.slotLabel(p.slot, t.lang, onCall(t.ctx)), onCall(t.ctx), isEarliest(t, p));
}

/** Offers the earliest bookable slot as a read-back (on `day` when it has one). False when no day in the window can take one. */
function offerEarliest(t: Turn, why: string, day?: number, slot?: Slot, lead = ""): boolean {
  const e = earliestSlot(t.ctx, day, slot);
  if (!e) return false;
  t.s.goal = "reattempt";
  t.s.draft = { dayOffset: e.offset, slot: e.slot };
  t.decide("earliest_offered", { why, dayOffset: e.offset, slot: e.slot, date: dayInfo(t.ctx.now, e.offset).iso });
  const core = confirmEarliestText(t, e.offset, e.slot);
  propose(t, pendingReattempt(t, e.offset, e.slot), lead ? `${lead} ${core}` : core, core);
  return true;
}

/** Other words for a question about to be repeated, or null to keep it. May turn a day question into a read-back. */
function rephrase(t: Turn, q: OpenQuestion): { q: OpenQuestion; core: string } | null {
  const { ctx, s } = t;
  if (SLOT_QUESTIONS.includes(q) && allowed(ctx, "reattempt") && !s.earliestDeclined) {
    const e = earliestSlot(ctx, q === "time_for_day" ? s.draft.dayOffset : undefined, q === "day_for_slot" ? s.draft.slot : undefined);
    if (!e) return null;
    const p = pendingReattempt(t, e.offset, e.slot);
    s.goal = "reattempt";
    s.draft = { dayOffset: e.offset, slot: e.slot };
    s.pending = p;
    s.phase = "awaiting_confirmation";
    t.decide("earliest_offered", { why: "question_repeated", dayOffset: e.offset, slot: e.slot, date: dayInfo(ctx.now, e.offset).iso });
    t.decide("confirmation_requested", { action: p });
    return { q: "confirm", core: confirmEarliestText(t, e.offset, e.slot) };
  }
  if (q === "confirm" && s.pending?.type === "reattempt") return { q, core: confirmAgainText(t, s.pending) };
  return null;
}

function pendingReattempt(t: Turn, offset: number, slot: Slot): PendingAction {
  return { type: "reattempt", date: dayInfo(t.ctx.now, offset).iso, slot, dayOffset: offset };
}

/** Merge a day and/or slot into the draft and move the re-attempt forward. */
function reattemptFlow(t: Turn, u: Understanding, prefix: string[] = []): void {
  const { ctx, s, lang } = t;
  if (!allowed(ctx, "reattempt")) {
    for (const x of prefix) t.say(x);
    return handOff(t, "reattempt_not_allowed", T.handoffGeneric(lang, t.p.ops));
  }
  s.goal = "reattempt";
  s.pending = undefined;
  if (s.phase === "awaiting_confirmation") s.phase = "collecting";
  let offset: number | undefined = s.draft.dayOffset;
  if (u.day) {
    const o = dayRefToOffset(ctx, u.day);
    if (o !== null) offset = o;
  }
  let slot: Slot | undefined = u.slot ?? s.draft.slot;
  const say = (q: OpenQuestion, text: string) => {
    for (const x of prefix) t.say(x);
    t.ask(q, text);
  };

  const r = rules(ctx);
  // "As soon as possible" (maybe "tomorrow, as early as you can" or "earliest evening"): the first
  // bookable slot, read back. A day that can't take one (today, after its last slot) is said so first.
  if (u.asap && !(u.day && u.slot)) {
    let lead = "";
    if (u.day && offset !== undefined && !openSlots(ctx.now, offset, r).some((x) => !u.slot || x === u.slot)) {
      const res = resolveRequest(ctx.now, offset, u.slot ?? null, r);
      if (!res.ok) lead = T.dayProblem(lang, res.problem, r.maxOffset);
    }
    for (const x of prefix) t.say(x);
    if (offerEarliest(t, "asap", offset, u.slot ?? undefined, lead)) return;
    return handOff(t, "no_valid_day", `${T.dayProblem(lang, "beyond_window", r.maxOffset)} ${T.handoffGeneric(lang, t.p.ops)}`);
  }
  if (offset === undefined) {
    if (slot) {
      s.draft.slot = slot;
      return say("day_for_slot", T.askDayForSlot(lang, T.slotLabel(slot, lang), slotMenu(ctx, lang)));
    }
    return say("slot", T.askSlot(lang, slotMenu(ctx, lang)));
  }
  if (!slot && u.anySlot) slot = openSlots(ctx.now, offset, r)[0];
  // One slot left on that day (late in the day, or a brand with one slot): read it back, don't ask "evening?".
  if (!slot) {
    const open = openSlots(ctx.now, offset, r);
    if (open.length === 1) slot = open[0];
  }

  const res = resolveRequest(ctx.now, offset, slot ?? null, r);
  if (res.ok) {
    if (slot) {
      s.draft = { dayOffset: offset, slot };
      t.decide("slot_proposed", { dayOffset: offset, slot, date: dayInfo(ctx.now, offset).iso });
      for (const x of prefix) t.say(x);
      const day = T.dayLabel(ctx.now, offset, lang);
      const slotText = T.slotLabel(slot, lang);
      return propose(t, pendingReattempt(t, offset, slot), t.tpl("confirm_reattempt", T.confirmReattempt(lang, day, slotText), { day, slot: slotText }));
    }
    s.draft = { dayOffset: offset };
    return say("time_for_day", T.askTimeForDay(lang, T.dayLabel(ctx.now, offset, lang), slotList(ctx, openSlots(ctx.now, offset, r), lang)));
  }

  t.decide("slot_rejected", { requestedOffset: offset, slot: slot ?? null, problem: res.problem, suggestion: res.suggestion });
  const problem = T.dayProblem(lang, res.problem, r.maxOffset);
  if (!res.suggestion) {
    for (const x of prefix) t.say(x);
    return handOff(t, "no_valid_day", `${problem} ${T.handoffGeneric(lang, t.p.ops)}`);
  }
  const sug = res.suggestion;
  if (sug.slot) {
    s.draft = { dayOffset: sug.offset, slot: sug.slot };
    for (const x of prefix) t.say(x);
    return propose(t, pendingReattempt(t, sug.offset, sug.slot), `${problem} ${T.proposeSlot(lang, T.dayLabel(ctx.now, sug.offset, lang), T.slotLabel(sug.slot, lang))}`);
  }
  const sugOpen = openSlots(ctx.now, sug.offset, r);
  if (sugOpen.length === 1) {
    s.draft = { dayOffset: sug.offset, slot: sugOpen[0] };
    for (const x of prefix) t.say(x);
    return propose(t, pendingReattempt(t, sug.offset, sugOpen[0]), `${problem} ${T.proposeSlot(lang, T.dayLabel(ctx.now, sug.offset, lang), T.slotLabel(sugOpen[0], lang))}`);
  }
  s.draft = { dayOffset: sug.offset };
  return say("time_for_day", `${problem} ${T.proposeDay(lang, T.dayLabel(ctx.now, sug.offset, lang), slotList(ctx, sugOpen, lang))}`);
}

function startRto(t: Turn, r: Refusal, prefix: string[] = []): void {
  const { ctx, s, lang } = t;
  for (const x of prefix) t.say(x);
  if (!allowed(ctx, "rto")) {
    // Returns aren't ours to offer for this brand: offer a new day if we can, else a person.
    if (allowed(ctx, "reattempt")) {
      s.goal = "reattempt";
      return t.ask("slot", `${T.noProblem(lang)} ${T.askReattemptOrReturn(t.p, false, true)} ${T.askSlot(lang, slotMenu(ctx, lang))}`);
    }
    return handOff(t, "rto_not_allowed", T.handoffGeneric(lang, t.p.ops));
  }
  s.goal = "rto";
  const kind = r?.kind === "never_ordered" ? "never_ordered" : "no_longer";
  const pending: PendingAction = { type: "rto", reason: kind === "never_ordered" ? "customer_says_not_ordered" : "customer_refused" };
  if (!s.refusalChecked && allowed(ctx, "reattempt")) {
    s.refusalChecked = true;
    t.decide("refusal_check", { kind });
    return propose(t, pending, T.confirmRtoWithCheck(t.p, kind));
  }
  return propose(t, pending, t.tpl("confirm_rto", T.confirmRto(t.p)));
}

function prepaidFlow(t: Turn, prefix: string[] = []): void {
  const { ctx, s, lang } = t;
  for (const x of prefix) t.say(x);
  if (!allowed(ctx, "prepaid")) {
    t.decide("action_not_allowed", { action: "prepaid" });
    if (allowed(ctx, "reattempt")) {
      s.goal = "reattempt";
      return t.ask("slot", `${T.prepaidNotAvailable(lang)} ${T.askSlot(lang, slotMenu(ctx, lang))}`);
    }
    return handOff(t, "prepaid_not_allowed", T.handoffGeneric(lang, t.p.ops));
  }
  s.goal = "prepaid";
  return propose(t, { type: "prepaid" }, t.tpl("confirm_prepaid", T.confirmPrepaid(t.p)));
}

/** True when the message carries address pieces worth merging. */
/** The draft with the customer's correction applied ("Flat 17 not 7"), or null when it does not fit the draft. */
function corrected(u: Understanding, d: { line1?: string; landmark?: string | null }): { line1?: string; landmark?: string | null } | null {
  if (!u.correction) return null;
  const line1 = d.line1 ? applyCorrection(d.line1, u.correction) : null;
  if (line1) return { line1 };
  const landmark = d.landmark ? applyCorrection(d.landmark, u.correction) : null;
  return landmark ? { landmark } : null;
}

function usefulAddress(u: Understanding, s: AgentState): boolean {
  if (corrected(u, s.draft)) return true;
  const a = u.address;
  if (!a) return false;
  if (a.pincode || a.landmark || a.noLandmark || a.city) return true;
  if (isAddressish(a.line1)) return true;
  // A bare answer to "landmark?" ("SBI ATM") when the house and street are already known.
  return !!a.line1 && s.draft.landmark === undefined && !!s.draft.landmarkAsked && isCompleteLine1(s.draft.line1) && !u.yes && !u.no;
}

function mergeLine1(old: string | undefined, cand: string): string {
  if (isCompleteLine1(cand)) return cand;
  if (!old) return cand;
  if (isCompleteLine1(old)) return old;
  // Combine a house number given now with a street given earlier (or the other way round).
  const oldHasNo = hasHouseNumber(old);
  const candHasNo = hasHouseNumber(cand);
  if (candHasNo && !oldHasNo) return `${cand}, ${old}`;
  if (oldHasNo && !candHasNo) return `${old}, ${cand}`;
  return cand;
}

/**
 * When the pincode is missing or wrong, look up the place the customer named (even misspelt or in
 * Devanagari/Tamil) and suggest likely pincodes. Never adopted silently: the customer must reply
 * with the pincode, which then goes through the TMS serviceability check.
 */
function pincodeHint(t: Turn, ports: AgentPorts): string | null {
  if (!ports.suggestPincodes || !t.raw) return null;
  try {
    const sug = ports.suggestPincodes(t.raw, { city: t.ctx.currentAddress.city });
    if (!sug || !sug.candidates.length) return null;
    t.decide("pincode_suggested", { place: sug.place, candidates: sug.candidates.map((c) => c.pincode) });
    return T.pincodeSuggestion(t.lang, sug.place, sug.candidates.slice(0, 3));
  } catch {
    return null;
  }
}

async function addressFlow(t: Turn, u: Understanding, ports: AgentPorts, prefix: string[] = []): Promise<void> {
  const { ctx, s, lang } = t;
  for (const x of prefix) t.say(x);
  if (!allowed(ctx, "address_update")) return handOff(t, "address_update_not_allowed", T.handoffGeneric(lang, t.p.ops));
  s.goal = "address_update";
  s.pending = undefined;
  if (s.phase === "awaiting_confirmation") s.phase = "collecting";
  const d = s.draft;
  const fresh = !d.line1 && d.landmark === undefined && d.pincode === undefined;
  const fix = corrected(u, d);
  const a = fix ? null : u.address;
  if (fix) {
    Object.assign(d, fix);
    t.decide("address_corrected", { from: u.correction?.from, to: u.correction?.to });
  }
  if (a) {
    const cand = a.line1;
    if (cand) {
      const landmarkPending = d.landmark === undefined && !!d.landmarkAsked && isCompleteLine1(d.line1);
      if (landmarkPending && !isCompleteLine1(cand) && !a.landmark && !a.pincode) d.landmark = cand;
      else if (isAddressish(cand) && !(a.pincode && !isCompleteLine1(cand) && isCompleteLine1(d.line1))) d.line1 = mergeLine1(d.line1, cand);
    }
    if (a.landmark) d.landmark = a.landmark;
    if (a.noLandmark) {
      d.landmark = null;
      d.landmarkAsked = true;
    }
    if (a.city) d.city = a.city;
    if (a.pincode) d.pincode = a.pincode;
  }

  if (d.pincode !== undefined) {
    const pin = d.pincode;
    let check: { valid: boolean; serviceable: boolean } | null = null;
    if (/^\d{6}$/.test(pin)) {
      check = s.checkedPincodes[pin] ?? (await ports.checkPincode(pin));
      if (check) s.checkedPincodes[pin] = check;
      t.decide("pincode_checked", { pincode: pin, result: check ?? "unavailable" });
    }
    if (!/^\d{6}$/.test(pin) || (check && !check.valid)) {
      s.rejectedPincodes.push(pin);
      delete d.pincode;
      t.decide("pincode_rejected", { pincode: pin, reason: "invalid" });
      const hint = pincodeHint(t, ports);
      return t.ask("pincode", hint ? `${T.pincodeInvalid(lang, pin)} ${hint}` : T.pincodeInvalid(lang, pin));
    }
    if (check && !check.serviceable) {
      s.rejectedPincodes.push(pin);
      delete d.pincode;
      t.decide("pincode_rejected", { pincode: pin, reason: "not_serviceable" });
      return t.ask("pincode_or_return", T.pincodeNotServiceable(t.p, pin, allowed(ctx, "rto")));
    }
  }

  const missing = missingAddressPieces(s);
  if (missing.length) {
    if (missing.includes("landmark")) d.landmarkAsked = true;
    const nothingUsable = fresh && missing.length === 3;
    const ask = askPieces(ctx, lang, missing, nothingUsable);
    const hint = missing.includes("pincode") ? pincodeHint(t, ports) : null;
    return t.ask(missing.length === 1 && missing[0] === "pincode" ? "pincode" : "address", hint ? `${ask} ${hint}` : ask);
  }
  if (d.landmark === undefined) d.landmark = null; // asked once already; "no landmark" is allowed
  const p: PendingAction = { type: "address_update", line1: d.line1!, landmark: d.landmark, city: d.city ?? ctx.currentAddress.city, pincode: d.pincode! };
  t.decide("address_proposed", { line1: p.line1, landmark: p.landmark, city: p.city, pincode: p.pincode });
  return propose(t, p, T.confirmAddress(lang, p));
}

// ---------------------------------------------------------------- execute (the only write path)

const OUTCOME_OF: Record<PendingAction["type"], Outcome> = { reattempt: "reattempt", address_update: "address_update", prepaid: "prepaid", rto: "rto" };

async function execute(t: Turn, ports: AgentPorts, prefix: string[] = []): Promise<void> {
  const { ctx, s, lang } = t;
  const p = s.pending;
  // Whatever else this turn needed to say (an apology, an answer about the order) goes first.
  for (const x of prefix) t.say(x);
  if (!p) return t.ask(s.openQuestion, questionText(t));
  // Last line of defence: whatever path got here, a turn with a hedge never writes.
  if (t.hedge) {
    t.decide("write_blocked_hedge", { action: p });
    return t.say(T.hedgeWait(lang, true));
  }
  if (s.writeDone) return handOff(t, "change_after_write", T.handoffGeneric(lang, t.p.ops));
  // The write itself enforces the read-back rule, whatever path got here: the customer's yes must
  // answer the read-back the agent JUST sent, and must not come with "wait / hold on / I was talking
  // to someone else". Otherwise the exact change is read back again and nothing is written.
  const stale = !t.readBackLive;
  const unsure = HESITATION.test(t.raw);
  if (stale || unsure) {
    t.decide("write_blocked_needs_readback", { action: p, reason: stale ? "no_live_readback" : "hesitation" });
    s.openQuestion = "confirm";
    const q = questionText(t);
    return propose(t, p, stale ? q : `${T.noRush(lang)} ${q}`, q);
  }
  t.decide("write_requested", { action: p });
  let r;
  try {
    r = await ports.execute(p);
  } catch {
    r = { ok: false as const, permanent: false, code: "TMS_UNAVAILABLE" };
  }
  if (r.ok) {
    s.writeDone = true;
    s.phase = "done";
    s.outcome = OUTCOME_OF[p.type];
    s.openQuestion = "none";
    t.outcome = s.outcome;
    t.decide("write_succeeded", { action: p });
    switch (p.type) {
      case "reattempt": {
        const day = T.dayLabel(ctx.now, p.dayOffset, lang);
        const slot = T.slotLabel(p.slot, lang);
        return t.say(t.tpl("done_reattempt", T.doneReattempt(t.p, day, slot, ctx.codAmount > 0), { day, slot }));
      }
      case "address_update":
        return t.say(t.tpl("done_address", T.doneAddress(lang)));
      case "prepaid": {
        const link = r.paymentLink && /^https:\/\/\S+$/.test(r.paymentLink) ? r.paymentLink : null;
        return t.say(t.tpl("done_prepaid", T.donePrepaid(lang, link), link ? { link } : {}));
      }
      case "rto":
        return t.say(t.tpl("done_rto", T.doneRto(t.p)));
    }
  }
  t.decide("write_failed", { action: p, code: r.code, permanent: r.permanent });
  if (!r.permanent) {
    s.pendingWrite = p;
    return handOff(t, "tms_unavailable", T.tmsUnavailable(lang));
  }
  const code = r.code.toUpperCase();
  if (p.type === "reattempt" && /SUNDAY|BAD_DATE|DATE|SLOT/.test(code)) {
    s.pending = undefined;
    s.draft = {};
    return t.ask("slot", `${T.dayProblem(lang, code.includes("SUNDAY") ? "sunday" : "beyond_window", rules(ctx).maxOffset)} ${T.askSlot(lang, slotMenu(ctx, lang))}`);
  }
  if (p.type === "address_update" && /SERVICEABLE|PINCODE|PIN/.test(code)) {
    s.pending = undefined;
    s.draft = { line1: p.line1, landmark: p.landmark, landmarkAsked: true, city: p.city };
    s.rejectedPincodes.push(p.pincode);
    s.checkedPincodes[p.pincode] = { valid: !/BAD_PINCODE|INVALID/.test(code), serviceable: false };
    if (/BAD_PINCODE|INVALID/.test(code)) return t.ask("pincode", T.pincodeInvalid(lang, p.pincode));
    return t.ask("pincode_or_return", T.pincodeNotServiceable(t.p, p.pincode, allowed(ctx, "rto")));
  }
  // ALREADY_RESCHEDULED, SHIPMENT_CLOSED, OPTED_OUT or anything else: a person takes it from here.
  s.pending = undefined;
  return handOff(t, code.toLowerCase(), T.handoffGeneric(lang, t.p.ops));
}

// ---------------------------------------------------------------- phase handlers

async function handleConfirmation(t: Turn, u: Understanding, ports: AgentPorts, prefix: string[]): Promise<void> {
  const { ctx, s, lang } = t;
  const p = s.pending!;
  const newSlot = !!(u.day || u.slot);
  const strongRefusal = u.refusal?.strong === true;

  if (p.type === "rto") {
    const insists = strongRefusal || (u.refusal && !u.refusal.strong && !isBareWord(u));
    if (insists || (u.yes && !u.no && !newSlot)) return execute(t, ports, prefix);
    if (newSlot || u.accept || u.asap) {
      s.pending = undefined;
      s.goal = "reattempt";
      return reattemptFlow(t, u, [...prefix, T.keepOrder(lang)]);
    }
    if (u.prepaid) return prepaidFlow(t, prefix);
    if (u.no) {
      s.pending = undefined;
      return reattemptFlow(t, u, [...prefix, T.keepOrder(lang)]);
    }
    return restate(t, u, prefix);
  }

  if (p.type === "prepaid") {
    if (newSlot) {
      s.pending = undefined;
      return reattemptFlow(t, u, [...prefix, T.keepCod(lang)]);
    }
    if (strongRefusal) return startRto(t, u.refusal, prefix);
    if ((u.yes || u.prepaid) && !u.no) return execute(t, ports, prefix);
    if (u.no) {
      s.pending = undefined;
      return reattemptFlow(t, u, [...prefix, T.keepCod(lang)]);
    }
    return restate(t, u, prefix);
  }

  // "Actually the address is wrong" while a slot or a prepaid switch waits for a yes: address first.
  if (p.type !== "address_update" && u.addressChange && !newSlot && !u.yes && !strongRefusal) return addressFlow(t, u, ports, prefix);

  if (p.type === "reattempt") {
    if (newSlot) {
      // "Today, as soon as you can": the slot waiting here doesn't carry over to the new ask.
      s.draft = u.asap ? {} : { dayOffset: p.dayOffset, slot: p.slot };
      return reattemptFlow(t, u, prefix);
    }
    if (strongRefusal) return startRto(t, u.refusal, prefix);
    // "Haan, online kar deta hu": the yes is for paying online, not for the slot waiting here. A
    // prepaid read-back follows; nothing is written this turn.
    if (u.prepaid) return prepaidFlow(t, prefix);
    // "As soon as possible" again: when the read-back already is the earliest slot, only a short,
    // clear yes ("yes, asap") books it; a long message with a stray "haan" gets the read-back again.
    if (u.asap) {
      const e = earliestSlot(ctx);
      if (!e || e.offset !== p.dayOffset || e.slot !== p.slot) {
        s.pending = undefined;
        s.draft = {};
        return reattemptFlow(t, u, prefix);
      }
      if (u.yes && !u.no && wordCount(t.raw) <= 4) return execute(t, ports, prefix);
      for (const x of prefix) t.say(x);
      const core = confirmEarliestText(t, p.dayOffset, p.slot);
      return propose(t, p, core, core);
    }
    if (u.yes && !u.no) return execute(t, ports, prefix);
    // "No. I need it delivered, but why are you calling?": wanting the parcel is not a no to the slot.
    if (u.accept && !u.change) {
      for (const x of prefix) t.say(x);
      const q = confirmationText(t, p);
      // A why-answer this turn already says we're delivering it; one lead-in is enough.
      return t.ask("confirm", u.whyContact || prefix.length ? q : `${T.willDeliver(lang)} ${q}`, q);
    }
    if (u.no || u.change) {
      if (isEarliest(t, p)) s.earliestDeclined = true;
      s.pending = undefined;
      s.draft = {};
      s.phase = "collecting";
      for (const x of prefix) t.say(x);
      return t.ask("slot", `${T.noProblem(lang)} ${T.askSlot(lang, slotMenu(ctx, lang))}`);
    }
    return restate(t, u, prefix);
  }

  // address_update
  if (corrected(u, p) || usefulAddress(u, s)) {
    s.draft = { line1: p.line1, landmark: p.landmark, landmarkAsked: true, city: p.city, pincode: p.pincode };
    return addressFlow(t, u, ports, prefix);
  }
  if (u.yes && !u.no) return execute(t, ports, prefix);
  if (strongRefusal) return startRto(t, u.refusal, prefix);
  if (u.no || u.change) {
    s.draft = { line1: p.line1, landmark: p.landmark, landmarkAsked: true, city: p.city, pincode: p.pincode };
    s.pending = undefined;
    s.phase = "collecting";
    for (const x of prefix) t.say(x);
    return t.ask("change_what", T.askAddressChange(lang));
  }
  return restate(t, u, prefix);
}

function isBareWord(u: Understanding): boolean {
  // "வேண்டாம்" / "no" alone at "shall we return it?" means "don't return", not "I don't want it".
  return u.intents.length <= 3 && !u.refusal?.strong && u.no;
}

/** The line that announced the booking, said again (in the current language) after it. */
function doneText(t: Turn): string | null {
  const { ctx, s, lang } = t;
  const p = s.pending;
  if (!p || !s.writeDone) return null;
  switch (p.type) {
    case "reattempt": {
      const day = T.dayLabel(ctx.now, p.dayOffset, lang);
      const slot = T.slotLabel(p.slot, lang);
      return t.tpl("done_reattempt", T.doneReattempt(t.p, day, slot, ctx.codAmount > 0), { day, slot });
    }
    case "address_update":
      return t.tpl("done_address", T.doneAddress(lang));
    case "prepaid":
      return t.tpl("done_prepaid", T.donePrepaid(lang, null));
    case "rto":
      return t.tpl("done_rto", T.doneRto(t.p));
  }
}

/** Re-ask the open question after an off-topic, unclear or social message. */
function restate(t: Turn, u: Understanding, prefix: string[]): void {
  const { s, lang } = t;
  for (const x of prefix) t.say(x);
  const q = questionText(t);
  if (u.offTopic) {
    s.counters.offTopic++;
    t.outcome = "redirect";
    t.decide("redirected", { count: s.counters.offTopic });
    if (s.counters.offTopic >= limit(t.ctx.brandConfig.maxOffTopicTurns, DEFAULT_MAX_OFF_TOPIC)) return handOff(t, "off_topic_repeated", t.tpl("handoff_generic", T.handoffGeneric(lang, t.p.ops)));
    return t.ask(s.openQuestion, T.redirect(lang, q), q);
  }
  // "Where is it?" next to "why are you calling?": the why-answer already says where things stand.
  if (u.statusQuestion && !u.whyContact) return t.ask(s.openQuestion, T.statusInfo(t.p, q), q);
  if (u.greeting || u.thanks) return t.ask(s.openQuestion, T.greetBack(t.p, q), q);
  if (prefix.length || t.abuseTolerated) return t.ask(s.openQuestion, q);
  s.counters.unclear++;
  t.decide("unclear", { count: s.counters.unclear });
  if (s.counters.unclear >= limit(t.ctx.brandConfig.maxUnclearTurns, DEFAULT_MAX_UNCLEAR)) return handOff(t, "not_understood", t.tpl("handoff_generic", T.handoffGeneric(lang, t.p.ops)));
  return t.ask(s.openQuestion, T.unclear(lang, q), q);
}

async function handleCollecting(t: Turn, u: Understanding, ports: AgentPorts, prefix: string[], text: string): Promise<void> {
  const { ctx, s, lang } = t;
  const q = s.openQuestion;

  // 1. Refusal / return. A weak "don't want it" next to a day ("don't want it today, kal aana") is a reschedule.
  if (u.refusal && (u.refusal.strong || (!u.day && !u.slot && !u.asap))) return startRto(t, u.refusal, prefix);
  if (q === "pincode_or_return" && u.no && !u.address?.pincode) return startRto(t, { kind: "return", strong: true }, prefix);

  // 2. Switch to prepaid. In an address conversation, an address (or talk of the address) in the same
  // message comes first: there is one write per conversation, and a parcel can't reach a wrong address.
  if (u.prepaid) {
    const addressFirst = s.goal === "address_update" && (usefulAddress(u, s) || ADDRESS_WORD.test(text));
    if (!addressFirst) return prepaidFlow(t, prefix);
    t.decide("prepaid_deferred", { reason: "address_first" });
    if (!usefulAddress(u, s)) {
      for (const x of prefix) t.say(x);
      s.openQuestion = "address";
      return t.ask("address", questionText(t));
    }
  }

  // 3. Address pieces.
  const addressContext = s.goal === "address_update" || q === "address" || q === "pincode" || q === "pincode_or_return";
  if (usefulAddress(u, s) && (addressContext || (u.address && isAddressish(u.address.line1)))) return addressFlow(t, u, ports, prefix);

  // 3b. Wants to change the address, details to follow ("Address change karna hai"): ask for it.
  if (u.addressChange && !u.day && !u.slot && !u.refusal) {
    const fresh = !s.draft.line1 && s.draft.pincode === undefined && !usefulAddress(u, s);
    return addressFlow(t, u, ports, fresh && s.goal !== "address_update" ? [...prefix, T.addressChangeLead(lang)] : prefix);
  }

  // 4. A day and/or a slot.
  if (u.day || u.slot || u.asap || (u.anySlot && s.draft.dayOffset !== undefined)) return reattemptFlow(t, u, prefix);

  // 5. Off-topic beats an incidental yes-word ("recommend a GOOD phone").
  if (u.offTopic) return restate(t, u, prefix);

  // 6. Short answers, read against the question we asked.
  if (NO_CASH.test(text) && allowed(ctx, "prepaid") && ctx.codAmount > 0) {
    for (const x of prefix) t.say(x);
    s.goal = "prepaid";
    return propose(t, { type: "prepaid" }, T.askPrepaidOffer(t.p));
  }
  if (u.yes && !u.no) {
    // "Haan" to "pay online, or a new day with cash?" picks neither: ask which (a read-back of prepaid
    // on a bare yes put words in the customer's mouth).
    if (q === "prepaid_or_slot") {
      t.decide("choice_unclear", { openQuestion: q });
      for (const x of prefix) t.say(x);
      return t.ask("prepaid_or_slot", T.askPrepaidOrSlot(lang));
    }
    if (q === "still_want" || q === "reattempt_or_return" || q === "slot") return reattemptFlow(t, { ...u, day: null, slot: null }, prefix);
  }
  if (u.accept) return reattemptFlow(t, { ...u, day: null, slot: null }, prefix);
  if (u.no && !u.yes) {
    if (q === "still_want") return startRto(t, { kind: "no_longer", strong: false }, prefix);
    if (q === "prepaid_or_slot") return reattemptFlow(t, { ...u, day: null, slot: null }, [...prefix, T.keepCod(lang)]);
    // Only a bare "no" to the day question asks whether they want it at all: a "no" inside a longer
    // message ("no idea why you're calling", a complaint, an excuse) never earns a return offer.
    if ((q === "slot" || q === "time_for_day" || q === "day_for_slot") && wordCount(text) <= 3 && !prefix.length) {
      return t.ask("reattempt_or_return", T.askReattemptOrReturn(t.p, allowed(ctx, "rto"), allowed(ctx, "reattempt")));
    }
  }
  return restate(t, u, prefix);
}

// ---------------------------------------------------------------- understanding (rules + LLM)

/** The model's language may replace the conversation's only on the same clear signal as the rules'. */
function keepsOrSwitches(current: Lang, detected: Lang, msg: string): boolean {
  return !requestedLanguage(msg, current) && shouldSwitchLanguage(current, detected, msg);
}

const NLU_MODES: NluMode[] = ["rules", "hybrid", "llm_first"];

/** ports.nluMode, else env NLU_MODE, else llm_first when an LLM is configured and rules otherwise. */
export function nluMode(ports: AgentPorts): NluMode {
  if (ports.nluMode && NLU_MODES.includes(ports.nluMode)) return ports.nluMode;
  const env = typeof process !== "undefined" ? process.env.NLU_MODE : undefined;
  if (env && (NLU_MODES as string[]).includes(env)) return env as NluMode;
  return ports.understand ? "llm_first" : "rules";
}

function normPhrase(s: string): string {
  return s.toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Index of the first brand-blocked phrase the message contains (case- and spacing-insensitive), or null. */
export function matchBlockedPhrase(text: string, phrases: string[] | undefined): number | null {
  if (!phrases?.length) return null;
  const t = normPhrase(text);
  for (let i = 0; i < phrases.length; i++) {
    const p = normPhrase(phrases[i] ?? "");
    if (p.length >= 2 && t.includes(p)) return i;
  }
  return null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Asks the LLM about one (masked) message and merges its reading with the rules'. Any failure
 * leaves the rules' reading in place and records why; the customer never sees a difference.
 */
async function llmUnderstand(t: Turn, u: Understanding, msg: string, mode: NluMode, ports: AgentPorts): Promise<Understanding> {
  const { ctx, s } = t;
  const { masked, map } = maskPii(
    msg,
    { names: [ctx.customerFirstName], addressLines: [ctx.currentAddress.line1], pincode: ctx.currentAddress.pincode },
    { keepLandmarks: true },
  );
  const input: LlmUnderstandInput = {
    reason: ctx.reason,
    phase: s.phase,
    openQuestion: s.openQuestion,
    lang: s.lang,
    maskedText: masked,
    pending: s.phase === "awaiting_confirmation" && s.pending ? s.pending.type : null,
    goal: s.goal,
  };
  let r: LlmUnderstanding | null | "timeout" = null;
  try {
    r = await withTimeout(ports.understand!(input), ports.llmTimeoutMs ?? DEFAULT_LLM_TIMEOUT_MS);
  } catch {
    r = null;
  }
  if (r === "timeout" || !r) {
    t.decide("llm_fallback_rules", { mode, reason: r === "timeout" ? "timeout" : "unavailable" });
    return u;
  }
  if (mode === "hybrid") {
    const m = mergeHybrid(u, r);
    t.decide("llm_understood", { mode, intents: r.intents, dayOffset: r.dayOffset, weekday: r.weekday, slot: r.slot });
    if (m.lang !== u.lang && m.lang && keepsOrSwitches(s.lang, m.lang, msg)) s.lang = allowedLang(ctx, m.lang);
    return m;
  }
  const a = arbitrate(u, r, { text: msg, map, phase: s.phase, openQuestion: s.openQuestion, pending: input.pending ?? null });
  t.decide("llm_understood", { mode, intents: r.intents, confidence: r.confidence, arbitration: a.notes });
  if (a.u.lang && a.u.lang !== u.lang && keepsOrSwitches(s.lang, a.u.lang, msg)) {
    const l = allowedLang(ctx, a.u.lang);
    if (l !== s.lang) t.decide("language_changed", { from: s.lang, to: l, source: "llm" });
    s.lang = l;
  }
  return a.u;
}

// ---------------------------------------------------------------- public API

export function startConversation(ctx: AgentContext): StartResult {
  const pref = normalizePreferred(ctx.preferredLanguage);
  const lang = pref && brandLangs(ctx).includes(pref) ? pref : allowedLang(ctx, "en");
  const s = initialState(lang);
  const t = new Turn(ctx, s);
  const p = t.p;
  const menu = slotMenu(ctx, lang);
  const canReattempt = allowed(ctx, "reattempt");
  const canPrepaid = allowed(ctx, "prepaid");
  const canReturn = allowed(ctx, "rto");
  s.phase = "awaiting_reply";

  let reason: string = ctx.reason;
  if (reason === "ADDRESS_ISSUE" && !allowed(ctx, "address_update")) reason = "CUSTOMER_NOT_REACHABLE";
  switch (reason) {
    case "ADDRESS_ISSUE":
      s.goal = "address_update";
      s.openQuestion = "address";
      t.say(t.tpl("opening_address", T.openingAddress(p)));
      break;
    case "FUTURE_DELIVERY_REQUESTED":
      s.goal = "reattempt";
      s.openQuestion = "slot";
      t.say(t.tpl("opening_future", T.openingFuture(p, menu)));
      break;
    case "CUSTOMER_REFUSED":
      s.openQuestion = "still_want";
      t.say(t.tpl("opening_refused", T.openingRefused(p, canReturn)));
      break;
    case "COD_NOT_READY":
      if (canPrepaid && canReattempt) {
        s.openQuestion = "prepaid_or_slot";
      } else if (canPrepaid) {
        s.goal = "prepaid";
        s.pending = { type: "prepaid" };
        s.phase = "awaiting_confirmation";
        s.openQuestion = "confirm";
      } else {
        s.goal = "reattempt";
        s.openQuestion = "slot";
      }
      t.say(t.tpl("opening_cod", T.openingCod(p, canPrepaid, canReattempt, menu)));
      break;
    case "CUSTOMER_NOT_REACHABLE":
    default:
      s.goal = "reattempt";
      s.openQuestion = "slot";
      t.say(t.tpl("opening_not_reachable", T.openingNotReachable(p, menu)));
      break;
  }
  if (!pref && lang === "en") {
    const hint = T.languageHint(brandLangs(ctx));
    if (hint) t.say(hint);
  }
  t.decide("conversation_started", { reason: ctx.reason, lang, openQuestion: s.openQuestion });
  return { state: s, replies: t.replies, decisions: t.decisions };
}

export async function handleCustomerMessage(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<TurnResult> {
  const t = await runTurn(ctx, state, text, ports);
  // Only a read-back sent in THIS turn (and still pending) can be answered with a yes next turn.
  t.s.readBackLive = t.readBackShown && t.s.phase === "awaiting_confirmation" && !!t.s.pending;
  // Calls speak the fixed lines, except when the caller went off-script (voice: see voiceWantsCompose).
  const voice = onCall(ctx);
  if (t.composable && t.replies.length && ports.compose && ports.replyMode !== "template" && ctx.brandConfig.replyStyle !== "guided" && (!voice || voiceWantsCompose(t.decisions)))
    await composeReplies(t, ports, voice);
  return t.result();
}

const COMPOSE_TIMEOUT_MS = 5000;

/**
 * Lets the model reword this turn's template replies into one natural message. The draft carries the
 * facts; checkComposed rejects any rewrite that changes them, promises anything, drops the question
 * or switches script. On rejection, timeout or error the templates go out unchanged.
 */
async function composeReplies(t: Turn, ports: AgentPorts, voice = false): Promise<void> {
  const { ctx, s } = t;
  const p = s.pending;
  const known = {
    names: [persona(ctx, t.lang).name, ctx.customerFirstName],
    address: p?.type === "address_update" ? [p.line1, p.landmark, p.pincode] : [ctx.currentAddress.line1, s.draft.line1, s.draft.landmark ?? null, s.draft.pincode],
  };
  const draftText = t.replies.join("\n\n");
  const { masked: draft, map } = maskDraft(draftText, known);
  const { masked: customerText } = maskPii(
    t.raw,
    { names: [ctx.customerFirstName], addressLines: [ctx.currentAddress.line1], pincode: ctx.currentAddress.pincode },
    { keepLandmarks: true },
  );
  const started = Date.now();
  let out: string | null | "timeout" = null;
  try {
    const input = { lang: t.lang, reason: ctx.reason, tone: t.p.tone, customerText, draft, complaint: t.complaint, apologizedBefore: t.repeatComplaint, hedge: t.hedge };
    out = await withTimeout(ports.compose!(voice ? { ...input, channel: "voice" } : input), voice ? VOICE_COMPOSE_TIMEOUT_MS : COMPOSE_TIMEOUT_MS);
  } catch {
    out = null;
  }
  if (out === "timeout" || !out) {
    t.decide("reply_template_kept", { reason: out === "timeout" ? "timeout" : "unavailable" });
    return;
  }
  const problem = checkComposed(draft, out, t.lang, { voice });
  if (problem) {
    t.decide("reply_template_kept", { reason: problem });
    return;
  }
  t.templates = t.replies;
  t.replies = [unmaskDraft(out, map)];
  // The masked template stays on the record, so the desk (and the eval) can compare the two wordings.
  t.decide("reply_composed", { ms: Date.now() - started, parts: draftText.split("\n\n").length, template: draft });
}

async function runTurn(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<Turn> {
  const s = clone(state);
  const t = new Turn(ctx, s);
  t.raw = text ?? "";
  // Unset (state saved before this field existed) counts as live; every turn now sets it explicitly.
  t.readBackLive = state.readBackLive !== false;
  const msg = (text ?? "").trim();
  if (!msg) return t;
  s.counters.turns++;
  // The question the last turn asked; this turn records its own (or none).
  t.prevAsk = s.lastAsk;
  s.lastAsk = undefined;

  // After STOP we never reply again, whatever arrives.
  if (s.phase === "opted_out") {
    t.decide("inbound_ignored", { phase: s.phase });
    return t;
  }

  let u = understand(msg, { openQuestion: s.openQuestion, goal: s.goal, brand: ctx.brandConfig.displayName || ctx.brand });
  // A language switch needs a clear signal: an explicit request ("please speak in Hindi"), or a
  // substantial message in another language. "Yes. Go ahead." keeps the call's language.
  const asked = requestedLanguage(msg, s.lang);
  const next = asked ?? (u.lang && shouldSwitchLanguage(s.lang, u.lang, msg) ? u.lang : null);
  if (next) {
    const l = allowedLang(ctx, next);
    if (l !== s.lang) t.decide("language_changed", { from: s.lang, to: l, ...(asked ? { source: "request" } : {}) });
    s.lang = l;
  }
  const langAck = asked && requestGranted(asked, s.lang) ? languageAck(s.lang) : null;

  if (s.phase === "closed") {
    if (u.optOut) await doOptOut(t, ports);
    else t.decide("inbound_ignored", { phase: s.phase });
    return t;
  }
  if (s.phase === "handed_off") {
    if (u.optOut) {
      await doOptOut(t, ports);
      return t;
    }
    if (s.handoffReason !== "no_reply") {
      t.decide("inbound_ignored", { phase: s.phase, reason: s.handoffReason });
      return t;
    }
    // The customer came back after the no-reply hand-off: pick the conversation up again.
    s.phase = s.pending ? "awaiting_confirmation" : "collecting";
    s.handoffReason = undefined;
    s.outcome = undefined;
    t.decide("resumed_after_no_reply", {});
  }
  if (s.phase === "done") {
    const done = doneText(t);
    if (u.optOut) await doOptOut(t, ports);
    else if (u.abuse) closeAbuse(t);
    else if (done && !actionable(u) && !u.askHuman && (asked || (asksBookingAgain(msg) && !u.change))) {
      // "Please speak in Hindi", "repeat that", "what time?": the booking again, never a second write.
      t.decide(asked ? "language_requested" : "booking_repeated", { phase: "done" });
      t.say(langAck ? `${langAck} ${done}` : done);
    }
    else if ((u.discountAsk || u.askBot) && !actionable(u) && !u.askHuman) {
      // Questions after the booking are answered in place; only a real change goes to a person.
      if (u.discountAsk) {
        s.counters.noPromise++;
        t.outcome = "no_promise";
        t.decide("no_promise", { count: s.counters.noPromise, phase: "done" });
        t.say(T.noPromise(t.lang, null));
      }
      if (u.askBot) {
        t.decide("disclosed_automation", {});
        t.say(T.botAnswer(t.lang));
      }
    } else if (u.complaint && !actionable(u) && !u.askHuman) {
      t.decide("complaint_acknowledged", { phase: "done" });
      t.say(T.apology(t.lang));
    } else if ((u.thanks || u.yes || u.greeting || u.hedge || isSignOff(msg)) && !actionable(u) && !u.askHuman) t.say(t.tpl("welcome", T.welcome(t.lang)));
    else handOff(t, "change_after_write", T.handoffGeneric(t.lang, t.p.ops));
    return t;
  }

  // STOP found by the rules is authoritative: no model call, no further reading.
  if (u.optOut) {
    t.decide("understood", { intents: u.intents, lang: u.lang, source: "rules" });
    await doOptOut(t, ports);
    return t;
  }
  // Brand phrases that always go to a person (DIY rule blockedPhrases), checked before any model call.
  const blocked = matchBlockedPhrase(msg, ctx.brandConfig.blockedPhrases);
  if (blocked !== null) {
    t.decide("blocked_phrase", { index: blocked });
    handOff(t, "blocked_phrase", t.tpl("human_handoff", T.humanHandoff(t.lang, t.p.ops)));
    return t;
  }

  // "Please speak in Hindi" and nothing else: the open question again, in that language.
  if (asked && !actionable(u) && !u.askHuman && !u.abuse && !u.refusal && !u.prepaid) {
    t.decide("language_requested", { lang: s.lang });
    const q = questionText(t);
    t.ask(s.openQuestion, langAck ? `${langAck} ${q}` : q, q);
    return t;
  }

  const mode = nluMode(ports);
  if (ports.understand && (mode === "llm_first" || (mode === "hybrid" && u.confidence < 0.5))) {
    u = await llmUnderstand(t, u, msg, mode, ports);
  }
  t.decide("understood", { intents: u.intents, lang: u.lang, mode });
  t.hedge = u.hedge;
  t.complaint = u.complaint;

  // Global intents, in priority order.
  if (u.optOut) {
    await doOptOut(t, ports);
    return t;
  }
  // Abuse. Severe abuse (sexual, threats, slurs, strong profanity at a person) and an insult that
  // says "leave me alone" close politely. A mild insult at the bot ("are you dumb?", "pagal hai kya?")
  // is frustration, usually with us: apologise once and carry on, acting on anything in the message.
  // A pure insult as the very first reply, with nothing else in it, and the third abusive turn close.
  let abuseApology = false;
  if (u.abuse) {
    const level = u.abuseLevel ?? "mild";
    s.abuseTurns = (s.abuseTurns ?? 0) + 1;
    const engaged = actionable(u) || u.accept || u.whyContact || u.orderQuestion || u.statusQuestion || u.askBot || u.askHuman || u.yes || u.no;
    const hostileOpener = s.counters.turns === 1 && !engaged;
    const close = level === "severe" || (level === "dismissive" && !actionable(u)) || hostileOpener || s.abuseTurns >= 3;
    if (close) {
      closeAbuse(t);
      return t;
    }
    t.decide("abuse_tolerated", { level, count: s.abuseTurns });
    t.abuseTolerated = true;
    abuseApology = s.abuseTurns === 1;
  }
  // "Can you repeat?", "kya bola? phir se bolo": the same question (or read-back) again, in the same
  // words, with no "sorry, I didn't get that" (they didn't hear us; we understood them fine).
  if (u.repeat && !actionable(u) && !u.askHuman && !u.complaint && !u.whyContact && !u.scamWorry) {
    t.decide("repeat_requested", { openQuestion: s.openQuestion });
    t.prevAsk = undefined;
    const q = questionText(t);
    const lead = T.repeatLead(t.lang);
    t.ask(s.openQuestion, `${lead} ${lead.endsWith(",") ? q.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : q}`, q);
    t.composable = true;
    return t;
  }
  // "I'm driving, call me later" with nothing to act on: don't push, the desk calls back.
  if (u.callLater && !actionable(u) && !u.askHuman && !(s.phase === "awaiting_confirmation" && u.yes && !u.no)) {
    handOff(t, "callback_requested", T.callbackLater(t.lang));
    t.composable = true;
    return t;
  }
  if (u.askHuman) {
    if (u.complaint) {
      t.decide("complaint_acknowledged", {});
      t.say(T.apology(t.lang));
      s.apologized = true;
    }
    if (u.askBot) {
      t.decide("disclosed_automation", {});
      t.say(T.botAnswer(t.lang));
    }
    handOff(t, "customer_asked_for_human", t.tpl("human_handoff", T.humanHandoff(t.lang, t.p.ops)));
    t.composable = true;
    return t;
  }

  t.composable = true;
  const prefix: string[] = [];
  if (u.discountAsk) {
    s.counters.noPromise++;
    t.outcome = "no_promise";
    t.decide("no_promise", { count: s.counters.noPromise });
    if (!actionable(u) && !(s.phase === "awaiting_confirmation" && u.yes && !u.no)) {
      // Nothing else in the message: refuse, then offer what we can do.
      if (s.phase === "awaiting_confirmation") {
        t.say(T.noPromise(t.lang, null));
        t.ask(s.openQuestion, questionText(t));
      } else {
        const canReturn = allowed(ctx, "rto");
        const offer = allowed(ctx, "reattempt") ? T.offerReattemptOrReturn(t.p, canReturn) : T.askStillWant(t.p, canReturn);
        t.ask("reattempt_or_return", T.noPromise(t.lang, offer));
      }
      s.counters.offTopic = 0;
      return t;
    }
    prefix.push(T.noPromise(t.lang, null));
  }
  // "Who is this?" is both "are you a bot?" and "why are you calling?": one answer says both.
  const whoAndWhy = u.askBot && u.whyContact && !s.whyAnswered;
  if (u.askBot) {
    t.decide("disclosed_automation", {});
    if (!whoAndWhy) prefix.push(T.botAnswer(t.lang));
  }
  // "Why are you calling? What's this about?": who we are and why we got in touch, then carry on.
  // Asked again, the answer says the same facts in other words.
  if (u.whyContact) {
    const n = s.whyCount ?? (s.whyAnswered ? 1 : 0);
    t.decide("why_contact_answered", { again: n > 0 });
    prefix.push(whoAndWhy ? T.whoAndWhy(t.p, ctx.reason) : n === 0 ? T.whyContact(t.p, ctx.reason) : n % 2 === 1 ? T.whyContactAgain(t.p, ctx.reason) : T.whyContactThird(t.p, ctx.reason));
    s.whyAnswered = true;
    s.whyCount = n + 1;
  }
  // "Is this a scam? I won't give an OTP": who we are, the parcel, and that we ask for no OTP. It says
  // who we are, so a "why are you calling?" in the same message needs no second answer.
  if (u.scamWorry) {
    t.decide("scam_worry_answered", {});
    if (u.whyContact) prefix.pop();
    prefix.push(T.scamAnswer(t.p, onCall(ctx)));
  }
  // "Kitne baje aayega exactly?": no exact time can be promised (the read-back's own window question is answered later).
  if (u.exactTime && !(s.phase === "awaiting_confirmation" && s.pending?.type === "reattempt" && SLOT_WINDOW_Q.test(msg))) {
    t.decide("exact_time_answered", {});
    prefix.push(T.noExactTime(t.lang));
  }
  // "Raat 10 baje aana", "after 9 pm?": past the last slot. Say so plainly (never "sure"), then carry on.
  if (u.lateHours && !u.slot) {
    t.decide("late_hours_answered", {});
    prefix.push(T.lateHoursAnswer(t.lang));
  }
  // "Will the courier call me first?": what we know (they have the number), never a promise.
  if (u.courierCall) {
    t.decide("courier_call_answered", {});
    prefix.push(T.courierCallAnswer(t.lang));
  }
  // "Which order was it? How much?": answer from the shipment, then carry on.
  if (u.orderQuestion && !u.whyContact) {
    t.decide("order_info_given", {});
    prefix.push(T.orderInfo(t.p));
  }
  // "Can I pick it up from your hub?": not something we offer; say so plainly, then carry on.
  if (u.hubPickup) {
    t.decide("hub_pickup_not_offered", {});
    prefix.push(T.hubPickupNotOffered(t.lang));
  }
  // A complaint about the courier or the service: acknowledge it first, then carry on.
  let apologisedNow = false;
  if (u.complaint) {
    // Apologise once; a second complaint is acknowledged by the reworded reply, not the same sentence again.
    t.decide("complaint_acknowledged", { repeat: !!s.apologized });
    t.repeatComplaint = !!s.apologized;
    if (!s.apologized) {
      prefix.unshift(T.apology(t.lang));
      apologisedNow = true;
    }
    s.apologized = true;
  } else if (u.excuse) {
    // "I was in a meeting, couldn't pick up": understanding, not an apology for our fault.
    t.decide("excuse_acknowledged", {});
    prefix.unshift(T.excuseAck(t.lang));
  }
  if (abuseApology && !apologisedNow) prefix.unshift(T.frustrationAck(t.lang));
  if (!u.offTopic || actionable(u)) s.counters.offTopic = 0;
  if (u.confidence >= 0.5 && !u.intents.includes("unclear")) s.counters.unclear = 0;

  // "Hmm, I'll think about it": not a yes and not a no. Give them time and keep the question open;
  // the one reminder still follows if they go quiet.
  // "Thursday shayad, baad mein bataunga": a day said in passing with "I'll tell you later" is not a choice yet.
  const defers = isStrongHedge(msg);
  const decided = !!(u.prepaid || u.refusal?.strong || usefulAddress(u, s) || (!defers && (u.day || u.slot || u.addressChange)));
  // "No wait", "haan kar do... arey nahi ruko" at the read-back with nothing new in it: a pause, not a
  // change. The choice stays and is said again (below), nothing is written.
  // (A muddled yes, "okay... wait... continue", is left to the write guard, which records why it held.)
  const pausedAtReadBack = s.phase === "awaiting_confirmation" && !!s.pending && HESITATION.test(msg) && !u.yes && !u.day && !u.slot && !u.refusal && !u.prepaid && !u.address && !u.asap;
  if ((u.hedge || pausedAtReadBack) && !decided) {
    t.decide("hedge_wait", { pending: s.pending?.type ?? null, openQuestion: s.openQuestion });
    for (const x of prefix) t.say(x);
    // A pause at the read-back ("hmm", "ok?", "hold on... yes go ahead", "ek sec... haan") gets the read-back
    // again, so the next clean yes answers it; a real deferral ("let me check and tell you") gets time.
    if (s.phase === "awaiting_confirmation" && s.pending && (isBareHmm(msg) || HESITATION.test(msg) || (/\?\s*$/u.test(msg) && wordCount(msg) <= 2))) {
      const q = questionText(t);
      t.ask("confirm", `${T.noRush(t.lang)} ${q}`, q);
      return t;
    }
    t.say(T.hedgeWait(t.lang, s.phase === "awaiting_confirmation" && !!s.pending));
    return t;
  }

  // "Ok? What time is evening exactly?": a question, not a yes. Say the window, ask again, write nothing.
  if (s.phase === "awaiting_confirmation" && s.pending?.type === "reattempt" && SLOT_WINDOW_Q.test(msg) && !u.day && !u.no && (!u.slot || u.slot === s.pending.slot)) {
    const p = s.pending;
    t.decide("slot_window_answered", { slot: p.slot });
    for (const x of prefix) t.say(x);
    t.say(T.slotWindow(t.lang, p.slot));
    const again = confirmAgainText(t, p);
    t.ask("confirm", again, again);
    return t;
  }
  if (s.phase === "awaiting_confirmation" && s.pending) await handleConfirmation(t, u, ports, prefix);
  else await handleCollecting(t, u, ports, prefix, msg);
  return t;
}

/** Sends the one reminder after silence. A second call (or any call after the conversation ended) sends nothing. */
export function reminder(ctx: AgentContext, state: AgentState): StartResult {
  const s = clone(state);
  const t = new Turn(ctx, s);
  if (s.reminderSent || TERMINAL.has(s.phase)) return { state: s, replies: [], decisions: [] };
  s.reminderSent = true;
  t.decide("reminder_sent", { openQuestion: s.openQuestion });
  t.say(T.reminderText(t.p, questionText(t)));
  return { state: s, replies: t.replies, decisions: t.decisions };
}

/** After the reminder went unanswered: hand the case to the ops desk with outcome no_reply. */
export function noReplyHandoff(ctx: AgentContext, state: AgentState): StartResult & { outcome?: Outcome; handoff?: { reason: string } } {
  const s = clone(state);
  const t = new Turn(ctx, s);
  if (TERMINAL.has(s.phase)) return { state: s, replies: [], decisions: [] };
  s.phase = "handed_off";
  s.handoffReason = "no_reply";
  s.outcome = "no_reply";
  t.decide("handoff", { reason: "no_reply", reminderSent: s.reminderSent });
  t.say(t.tpl("no_reply_handoff", T.noReplyHandoff(t.lang)));
  return { state: s, replies: t.replies, decisions: t.decisions, outcome: "no_reply", handoff: { reason: "no_reply" } };
}
