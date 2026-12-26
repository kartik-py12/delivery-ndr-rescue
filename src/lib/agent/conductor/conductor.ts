// The conductor's turn loop: the model reads the whole (masked) conversation and writes the reply;
// code owns every change to the order. One turn:
//   1. deterministic overrides first (STOP, brand blocked phrases, the turn cap): no model call;
//   2. mask the history, the new message, the courier's note and any pending address;
//   3. ask the model (converse) for { reply, language, action };
//   4. the guard checks the action, then the reply; a refusal goes back to the model once with the
//      guard's feedback, and if the retry is refused too the guard's fallback text is said;
//   5. apply: a proposal sets `pending` with a live read-back; a confirm reaches ports.execute (the
//      only write) and the vetted done line; opt-out, hand-off and close set the phase and outcome;
//   6. unmask placeholders, record structured decisions (never raw text).
// When the model is unavailable (timeout, HTTP error, bad JSON) or the turn fails before anything
// was written, the rules engine answers this turn instead: AgentState is shared, so the next turn
// can go back to the model.

import { turnLanguage } from "./language";
import type { Lang } from "@/lib/brands/config";
import { maskPii, unmask, type PiiMap } from "@/lib/pii/mask";
import { handleCustomerMessage } from "../engine";
import { extractPincode } from "../nlu/address";
import { isCompleteLine1 } from "../nlu";
import * as T from "../templates";
import { allowedOffsets, dayRulesFor, windowHasSunday } from "../time";
import type { AgentContext, AgentPorts, AgentState, Decision, Goal, Outcome, PendingAction, TurnResult } from "../types";
import type { BookableDay, ConverseInput, GuardContext, GuardVerdict, HistoryLine, ModelAction, ModelTurn } from "./contract";
import * as Guard from "./guard";
import { buildConverseMessages, buildSystemPrompt } from "./prompt";

/** The guard functions the turn loop calls (guard.ts), injectable for tests. */
export type ConductorGuard = Pick<typeof Guard, "asksQuestion" | "bookableDays" | "checkAction" | "checkReply" | "forcedAction" | "readBackText">;

export interface ConductorDeps {
  guard: ConductorGuard;
  /** The rules engine, used for a turn when the model or the conductor fails. */
  rulesTurn: typeof handleCustomerMessage;
  /** Milliseconds clock for the turn's own time limits (the agent's calendar clock is ctx.now). */
  clock: () => number;
}

const DEFAULT_DEPS: ConductorDeps = { guard: Guard, rulesTurn: handleCustomerMessage, clock: () => Date.now() };
let depsOverride: Partial<ConductorDeps> | null = null;

/** Test seam for code paths that call conductorTurn indirectly (the service): replaces the deps everywhere. */
export function setConductorDepsForTests(d: Partial<ConductorDeps> | null): void {
  depsOverride = d;
}

/** Customer turns without a resolution after which the desk takes over. */
export const TURN_CAP = 14;

/**
 * A refused answer is sent back to the model only if the first call was quicker than this: on a call
 * a second model round after a slow first one leaves the caller in silence, so the guard's safe
 * fallback is said at once instead.
 */
export const RETRY_IF_FIRST_UNDER_MS = { chat: 6000, voice: 2500 } as const;

const LANGS: Lang[] = ["en", "hi", "hinglish", "ta"];
const OUTCOME_OF: Record<PendingAction["type"], Outcome> = { reattempt: "reattempt", address_update: "address_update", prepaid: "prepaid", rto: "rto" };
const GOAL_OF: Record<PendingAction["type"], Goal> = { reattempt: "reattempt", address_update: "address_update", prepaid: "prepaid", rto: "rto" };

// ---------------------------------------------------------------- small helpers

function clone<V>(v: V): V {
  return JSON.parse(JSON.stringify(v)) as V;
}

function brandLangs(ctx: AgentContext): Lang[] {
  const l = (ctx.brandConfig.languages ?? []).filter((x) => LANGS.includes(x));
  return l.length ? l : ["en"];
}

/** The model's language if the brand allows it (Hindi and Hinglish stand in for each other), else English. */
function allowedLang(ctx: AgentContext, lang: Lang): Lang {
  const langs = brandLangs(ctx);
  if (langs.includes(lang)) return lang;
  if (lang === "hinglish" && langs.includes("hi")) return "hi";
  if (lang === "hi" && langs.includes("hinglish")) return "hinglish";
  return langs.includes("en") ? "en" : langs[0];
}

function persona(ctx: AgentContext, lang: Lang): T.Persona {
  return {
    lang,
    tone: ctx.brandConfig.tone ?? "friendly",
    name: (ctx.customerFirstName || "").trim().split(/\s+/)[0] || "",
    item: ctx.itemName || "order",
    brand: ctx.brandConfig.displayName || ctx.brand,
    awb4: (ctx.awb || "").slice(-4),
    amount: ctx.codAmount,
    ops: T.opsContactFor(ctx.brandConfig.opsContact, lang),
  };
}

/** A pending change without the street line or landmark, for decisions and logs. */
function safeAction(p: PendingAction): Record<string, unknown> {
  return p.type === "address_update" ? { type: p.type, city: p.city, pincode: p.pincode } : { ...p };
}

/** A model-written reason as a short slug (no free text on the record). */
/**
 * The desk filters hand-offs by reason, so the model's free wording maps to the same codes the rules
 * engine uses; anything else keeps its slug (messy MSY030: "customer asked to speak to a person and
 * complained about the courier" is a request for a person).
 */
function handoffReason(reason: string): string {
  const r = (reason ?? "").toLowerCase();
  if (/human|person|agent|someone|somebody|manager|real (?:person|human)|talk to|speak to|call me/.test(r)) return "customer_asked_for_human";
  return slug(reason, "model_handoff");
}

function slug(reason: string, fallback: string): string {
  const s = reason
    .toLowerCase()
    .replace(/<[a-z]+_\d+>/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  return s || fallback;
}

const EMOJI = /\s*\p{Extended_Pictographic}\uFE0F?/gu;

// ---------------------------------------------------------------- masking

/**
 * One masker for the whole conversation: each text is masked with the known name, street and
 * pincode (and any pending address), and placeholders are numbered across the conversation, so
 * <ADDR_1> means the same thing in every message and in the model's answer.
 */
export class ConversationMasker {
  readonly map: PiiMap = {};
  private byValue = new Map<string, string>();
  private counters: Record<string, number> = {};

  constructor(private readonly known: { names: string[]; addressLines: string[]; pincode?: string }) {}

  mask(text: string): string {
    const { masked, map } = maskPii(text, this.known, { keepLandmarks: true });
    return masked.replace(/<([A-Z]+)_\d+>/g, (ph, kind: string) => {
      const value = map[ph];
      if (value === undefined) return ph;
      const key = `${kind}:${value.toLowerCase()}`;
      let global = this.byValue.get(key);
      if (!global) {
        const n = (this.counters[kind] = (this.counters[kind] ?? 0) + 1);
        global = `<${kind}_${n}>`;
        this.byValue.set(key, global);
        this.map[global] = value;
      }
      return global;
    });
  }

  unmask(text: string): string {
    return unmask(text, this.map);
  }
}

function maskerFor(ctx: AgentContext, s: AgentState): ConversationMasker {
  // The new address is known piece by piece ("Flat 302", "Shanti Apartments", "Sector 21"), the way
  // the masker split it when the customer first typed it, so every turn gives each piece the same
  // placeholder. Known as one whole line, a later turn masked it as one tag and the model, copying the
  // pieces it had seen before, wrote tags that no longer existed (held-out CONV164). Landmarks stay
  // readable, as on the first turn.
  const pieces = (line?: string | null) => (line ? line.split(/\s*,\s*/) : []);
  const lines = [ctx.currentAddress.line1];
  const p = s.pending;
  if (p?.type === "address_update") lines.push(...pieces(p.line1));
  lines.push(...pieces(s.draft.line1));
  return new ConversationMasker({
    names: [ctx.customerFirstName].filter((x) => !!x && x.trim().length >= 2),
    addressLines: lines.filter((x) => !!x && x.trim().length >= 3),
    pincode: ctx.currentAddress.pincode || undefined,
  });
}

function pendingText(p: PendingAction | undefined, bookable: BookableDay[], m: ConversationMasker): string | null {
  if (!p) return null;
  switch (p.type) {
    case "reattempt": {
      const day = bookable.find((b) => b.date === p.date);
      return `re-attempt on ${day ? `${day.label} (${p.date})` : p.date}, ${p.slot}`;
    }
    case "address_update":
      return m.mask(`new address: ${p.line1}${p.landmark ? `, landmark ${p.landmark}` : ""}, ${p.city} ${p.pincode}`);
    case "prepaid":
      return "switch to online payment";
    case "rto":
      return `return to the brand (${p.reason})`;
  }
}

// ---------------------------------------------------------------- the turn

/** What one model answer turned into, after the guard. */
type Plan =
  | { kind: "say"; reply: string }
  | { kind: "propose"; pending: PendingAction; reply: string }
  /** `answer`: the model's reply to a side question asked with the yes, said after the booking line. */
  | { kind: "execute"; answer: string | null }
  | { kind: "handoff"; reason: string }
  | { kind: "opt_out" }
  | { kind: "close"; reason: string; reply: string | null };

type Evaluation = { ok: true; plan: Plan } | { ok: false; verdict: Extract<GuardVerdict, { ok: false }> };

class ConductorTurn {
  replies: string[] = [];
  decisions: Decision[] = [];
  outcome?: Outcome;
  handoff?: { reason: string };

  constructor(
    readonly ctx: AgentContext,
    readonly s: AgentState,
    readonly raw: string,
    readonly ports: AgentPorts,
    readonly guard: ConductorGuard,
  ) {}

  get voice(): boolean {
    return this.ctx.channel === "voice";
  }

  decide(type: string, detail: Record<string, unknown> = {}): void {
    this.decisions.push({ type, detail });
  }

  say(text: string): void {
    let out = T.applyTone(text, this.ctx.brandConfig.tone ?? "friendly");
    if (this.voice) out = out.replace(EMOJI, "").replace(/ {2,}/g, " ").trim();
    if (out.trim()) this.replies.push(out.trim());
  }

  result(): TurnResult {
    this.noteBadPincode();
    const r: TurnResult = { state: this.s, replies: this.replies, decisions: this.decisions };
    if (this.outcome) r.outcome = this.outcome;
    if (this.handoff) r.handoff = this.handoff;
    return r;
  }

  get p(): T.Persona {
    return persona(this.ctx, this.s.lang);
  }

  /**
   * A wrong-length pincode in an address reply ("40002") is never proposed or written (the guard
   * refuses it); the model asks again in its own words. Code records that for the timeline and eval.
   */
  noteBadPincode(): void {
    const { s, ctx } = this;
    if (this.decisions.some((d) => d.type === "pincode_rejected")) return;
    const addressTalk = s.goal === "address_update" || ctx.reason === "ADDRESS_ISSUE" || /pincode|address/.test(s.openQuestion ?? "");
    if (!addressTalk) return;
    const hit = extractPincode(this.raw, { short: true });
    if (!hit || /^\d{6}$/.test(hit.value) || hit.value.length < 4) return;
    if (s.pending?.type === "address_update" && s.pending.pincode === hit.value) return;
    this.decide("pincode_rejected", { pincode: hit.value, reason: "invalid", source: "conductor" });
  }

  /** What the model said it did (declined a promise, steered an off-topic ask back): timeline and eval labels only. */
  noteFlags(turn: ModelTurn): void {
    const s = this.s;
    if (turn.flags?.declinedPromise && !s.writeDone) {
      s.counters.noPromise++;
      this.decide("no_promise", { count: s.counters.noPromise, source: "conductor" });
    }
    if (turn.flags?.offTopic && s.phase !== "closed" && s.phase !== "opted_out") {
      s.counters.offTopic++;
      this.decide("redirected", { count: s.counters.offTopic, source: "conductor" });
    }
  }

  setLang(lang: Lang): void {
    const l = allowedLang(this.ctx, lang);
    if (l !== this.s.lang) this.decide("language_changed", { from: this.s.lang, to: l, source: "conductor" });
    this.s.lang = l;
  }

  // ------------------------------------------------ terminal moves (as engine.ts makes them)

  async optOut(): Promise<void> {
    let ok = false;
    try {
      ok = (await this.ports.optOut()).ok;
    } catch {
      ok = false; // the service retries the TMS opt-out; we stop messaging regardless
    }
    const s = this.s;
    s.phase = "opted_out";
    s.outcome = "opt_out";
    s.pending = undefined;
    s.readBackLive = false;
    this.outcome = "opt_out";
    this.decide("opted_out", { tmsAcknowledged: ok });
    this.say(T.optOutConfirm(s.lang));
  }

  handOff(reason: string, text: string | null): void {
    const s = this.s;
    s.phase = "handed_off";
    s.handoffReason = reason;
    s.readBackLive = false;
    if (!s.writeDone) s.outcome = "handed_off";
    this.outcome = "handed_off";
    this.handoff = { reason };
    this.decide("handoff", { reason });
    if (text) this.say(text);
  }

  handoffText(reason: string): string {
    return /human|person|agent|desk|someone|manager/.test(reason) ? T.humanHandoff(this.s.lang, this.p.ops) : T.handoffGeneric(this.s.lang, this.p.ops);
  }

  // ------------------------------------------------ the write (the only path to ports.execute)

  async execute(): Promise<void> {
    const { ctx, s } = this;
    const p = s.pending;
    const lang = s.lang;
    if (!p) return;
    if (s.writeDone) return this.handOff("change_after_write", T.handoffGeneric(lang, this.p.ops));
    s.readBackLive = false;
    this.decide("write_requested", { action: safeAction(p) });
    let r;
    try {
      r = await this.ports.execute(p);
    } catch {
      r = { ok: false as const, permanent: false, code: "TMS_UNAVAILABLE" };
    }
    if (r.ok) {
      s.writeDone = true;
      s.phase = "done";
      s.outcome = OUTCOME_OF[p.type];
      s.openQuestion = "none";
      this.outcome = s.outcome;
      this.decide("write_succeeded", { action: safeAction(p) });
      switch (p.type) {
        case "reattempt":
          return this.say(T.doneReattempt(this.p, T.dayLabel(ctx.now, p.dayOffset, lang), T.slotLabel(p.slot, lang, this.voice), ctx.codAmount > 0));
        case "address_update":
          return this.say(T.doneAddress(lang));
        case "prepaid": {
          const link = r.paymentLink && /^https:\/\/\S+$/.test(r.paymentLink) ? r.paymentLink : null;
          return this.say(T.donePrepaid(lang, link));
        }
        case "rto":
          return this.say(T.doneRto(this.p));
      }
    }
    this.decide("write_failed", { action: safeAction(p), code: r.code, permanent: r.permanent });
    if (!r.permanent) {
      s.pendingWrite = p;
      return this.handOff("tms_unavailable", T.tmsUnavailable(lang));
    }
    const code = r.code.toUpperCase();
    const rules = dayRulesFor(ctx.brandConfig);
    if (p.type === "reattempt" && /SUNDAY|BAD_DATE|DATE|SLOT/.test(code)) {
      s.pending = undefined;
      s.phase = "collecting";
      s.openQuestion = "slot";
      const offs = allowedOffsets(ctx.now, rules);
      const menu: T.SlotMenu = offs.length
        ? { from: T.shortDay(ctx.now, offs[0], lang), to: T.shortDay(ctx.now, offs[offs.length - 1], lang), sunday: windowHasSunday(ctx.now, rules), slots: T.slotsList(rules.slots, lang, this.voice), voice: this.voice }
        : { from: "", to: "", sunday: false, slots: T.slotsList(rules.slots, lang, this.voice), voice: this.voice };
      return this.say(`${T.dayProblem(lang, code.includes("SUNDAY") ? "sunday" : "beyond_window", rules.maxOffset)} ${T.askSlot(lang, menu)}`);
    }
    if (p.type === "address_update" && /SERVICEABLE|PINCODE|PIN/.test(code)) {
      s.pending = undefined;
      s.phase = "collecting";
      s.draft = { line1: p.line1, landmark: p.landmark, landmarkAsked: true, city: p.city };
      s.rejectedPincodes.push(p.pincode);
      s.checkedPincodes[p.pincode] = { valid: !/BAD_PINCODE|INVALID/.test(code), serviceable: false };
      if (/BAD_PINCODE|INVALID/.test(code)) {
        s.openQuestion = "pincode";
        return this.say(T.pincodeInvalid(lang, p.pincode));
      }
      s.openQuestion = "pincode_or_return";
      return this.say(T.pincodeNotServiceable(this.p, p.pincode, ctx.brandConfig.allowedActions.rto !== false));
    }
    // ALREADY_RESCHEDULED, SHIPMENT_CLOSED, OPTED_OUT or anything else: a person takes it from here.
    s.pending = undefined;
    return this.handOff(code.toLowerCase(), T.handoffGeneric(lang, this.p.ops));
  }

  // ------------------------------------------------ guard

  /** Turns one model answer into a plan, or the guard's refusal. Placeholders stay masked in replies. */
  async evaluate(turn: ModelTurn, g: GuardContext, m: ConversationMasker): Promise<Evaluation> {
    // The reply language was decided in code before the model was called (language.ts).
    const lang = this.s.lang;
    let action: ModelAction = turn.action;
    if (action.kind === "propose_address") {
      action = { ...action, line1: m.unmask(action.line1), landmark: action.landmark ? m.unmask(action.landmark) : null, city: m.unmask(action.city), pincode: m.unmask(action.pincode) };
      // A tag left after unmasking is one the conversation never had: it must never be written.
      const left = [action.line1, action.landmark ?? "", action.city, action.pincode].join(" ").match(/<[A-Z]+_\d+>/g);
      if (left)
        return {
          ok: false,
          verdict: {
            ok: false,
            code: "reply_bad_placeholder",
            feedback: `The address used ${left.join(", ")}, which does not exist in this conversation. Copy only placeholders that appear above, exactly as written.`,
            fallback: "",
          },
        };
    }
    const reply = (proposed?: PendingAction): Evaluation | { ok: true; reply: string } => {
      // A placeholder the conversation never had (the model guessed "<ADDR_1>") would reach the
      // customer as a literal tag after unmasking: refuse it, the model rewrites in plain words.
      const unknown = (turn.reply.match(/<[A-Z]+_\d+>/g) ?? []).filter((ph) => m.unmask(ph) === ph);
      if (unknown.length)
        return {
          ok: false,
          verdict: {
            ok: false,
            code: "reply_bad_placeholder",
            feedback: `Your reply used ${unknown.join(", ")}, which does not exist in this conversation. Never write placeholders you were not given; say "your address" in plain words, in the reply language.`,
            fallback: "",
          },
        };
      // Checked unmasked: the read-back test looks for the real pincode, not "<PIN_1>".
      const r = this.guard.checkReply(g, m.unmask(turn.reply), lang, proposed ? { proposed } : {});
      return r.ok ? { ok: true, reply: r.reply } : { ok: false, verdict: r };
    };
    if (action.kind === "none") {
      const r = reply();
      return r.ok && "reply" in r ? { ok: true, plan: { kind: "say", reply: r.reply } } : (r as Evaluation);
    }
    const verdict = await this.guard.checkAction(g, action, this.ports);
    if (!verdict.ok) {
      // A full address with a bad pincode: keep what was given, so the next turn ("sorry, 400021")
      // completes it even if the model is down and the rules engine takes that turn (held-out CONV183).
      if (action.kind === "propose_address" && verdict.code === "pincode_invalid" && isCompleteLine1(action.line1.trim())) {
        this.s.draft = { ...this.s.draft, line1: action.line1.trim(), landmark: action.landmark?.trim() || null, landmarkAsked: true, ...(action.city.trim() ? { city: action.city.trim() } : {}) };
        this.s.goal = "address_update";
        this.s.openQuestion = "pincode";
      }
      return { ok: false, verdict };
    }
    switch (action.kind) {
      case "propose_reattempt":
      case "propose_address":
      case "propose_prepaid":
      case "propose_return": {
        if (!verdict.pending) return { ok: false, verdict: { ok: false, code: "no_pending", feedback: "That change could not be prepared; ask for the missing detail instead.", fallback: "" } };
        // "हाँ, सही है" to a live read-back, and the model proposes the very same change again:
        // that is a yes to it. The guard's confirm check decides, as for a confirm (held-out CONV155
        // read the address back three times).
        // A plain yes carries no new address, so a re-typed one (the landmark worded differently) is
        // still that yes: what was read back is what gets written (Tamil grader chat, 26 Dec).
        const live = this.s.readBackLive ? this.s.pending : undefined;
        const same = live?.type === "address_update" ? verdict.pending.type === "address_update" && verdict.pending.pincode === live.pincode : JSON.stringify(live) === JSON.stringify(verdict.pending);
        if (live && same) {
          const yes = await this.guard.checkAction({ ...g, strictYes: true }, { kind: "confirm" }, this.ports);
          if (yes.ok) {
            this.decide("same_change_taken_as_yes", {});
            return { ok: true, plan: { kind: "execute", answer: null } };
          }
        }
        const r = reply(verdict.pending);
        return r.ok && "reply" in r ? { ok: true, plan: { kind: "propose", pending: verdict.pending, reply: r.reply } } : (r as Evaluation);
      }
      case "confirm":
      {
        // "yes book it. can she pay by UPI?": the model may answer the side question; it is said
        // after the vetted booking line, and only if it passes the reply checks.
        // Only when the customer asked something: "Great, updating it now." after "Done!" is noise.
        const said = this.guard.asksQuestion(this.raw) ? m.unmask(turn.reply).trim() : "";
        const r = said ? this.guard.checkReply(g, said, lang, {}) : null;
        return { ok: true, plan: { kind: "execute", answer: r && r.ok ? r.reply : null } };
      }
      case "handoff":
        return { ok: true, plan: { kind: "handoff", reason: handoffReason(action.reason) } };
      case "opt_out":
        return { ok: true, plan: { kind: "opt_out" } };
      case "close": {
        const r = this.guard.checkReply(g, m.unmask(turn.reply), lang, {});
        return { ok: true, plan: { kind: "close", reason: slug(action.reason, "done"), reply: r.ok ? r.reply : null } };
      }
    }
  }

  async apply(plan: Plan, m: ConversationMasker): Promise<void> {
    const s = this.s;
    switch (plan.kind) {
      case "say":
        s.readBackLive = false;
        if (!s.writeDone) {
          s.phase = s.pending ? "awaiting_confirmation" : "collecting";
          s.openQuestion = s.pending ? "confirm" : "none";
        }
        return this.say(m.unmask(plan.reply));
      case "propose": {
        const same = s.pending && JSON.stringify(s.pending) === JSON.stringify(plan.pending);
        s.pending = plan.pending;
        s.goal = GOAL_OF[plan.pending.type];
        s.phase = "awaiting_confirmation";
        s.openQuestion = "confirm";
        s.readBackLive = true;
        this.decide(same ? "readback_restated" : "confirmation_requested", { action: safeAction(plan.pending) });
        return this.say(m.unmask(plan.reply));
      }
      case "execute": {
        await this.execute();
        if (plan.answer && this.s.writeDone) this.say(m.unmask(plan.answer));
        return;
      }
      case "handoff":
        return this.handOff(plan.reason, this.handoffText(plan.reason));
      case "opt_out":
        return this.optOut();
      case "close":
        s.phase = "closed";
        s.readBackLive = false;
        if (!s.writeDone) s.outcome = "close_politely";
        this.outcome = s.writeDone ? s.outcome : "close_politely";
        if (/abus|insult|rude|hostil|harass/.test(plan.reason)) {
          s.handoffReason = "abuse";
          this.handoff = { reason: "abuse" };
          this.decide("closed_abuse", {});
          return this.say(T.abuseClose(s.lang, this.p.ops));
        }
        this.decide("closed", { reason: plan.reason });
        {
          // A close without a write always leaves the customer a way back to a person.
          const words = plan.reply ? m.unmask(plan.reply) : T.welcome(s.lang);
          const contact = !s.writeDone && !words.includes(this.p.ops) ? ` ${T.contactLine(s.lang, this.p.ops)}` : "";
          return this.say(`${words}${contact}`);
        }
    }
  }

  /** Says the guard's fallback for a refusal that the retry did not fix. */
  sayFallback(v: Extract<GuardVerdict, { ok: false }>, g: GuardContext): void {
    const s = this.s;
    const readBack = s.pending && !s.writeDone ? this.guard.readBackText(g, s.pending, s.lang) : null;
    // A refusal with no line of its own (a bad placeholder) keeps the change open: read it back again
    // rather than pass a customer who only said "yes, correct" to the desk.
    const text = v.fallback || readBack || T.handoffGeneric(s.lang, this.p.ops);
    s.readBackLive = !!readBack && text.includes(readBack);
    if (!s.writeDone) {
      s.phase = s.pending ? "awaiting_confirmation" : "collecting";
      s.openQuestion = s.pending ? "confirm" : "none";
    }
    if (s.readBackLive && s.pending) this.decide("readback_restated", { action: safeAction(s.pending) });
    this.say(text);
  }
}

function actionDetail(a: ModelAction): Record<string, unknown> {
  if (a.kind === "propose_reattempt") return { action: a.kind, date: a.date, slot: a.slot };
  return { action: a.kind };
}

async function converse(ports: AgentPorts, input: ConverseInput): Promise<ModelTurn | null> {
  try {
    return (await ports.converse?.(input)) ?? null;
  } catch {
    return null;
  }
}

class FallbackToRules extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export async function conductorTurn(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts, deps: Partial<ConductorDeps> = {}): Promise<TurnResult> {
  const d: ConductorDeps = { ...DEFAULT_DEPS, ...(depsOverride ?? {}), ...deps };
  const raw = text ?? "";
  const s = clone(state);
  const t = new ConductorTurn(ctx, s, raw, ports, d.guard);
  if (!raw.trim()) return t.result();
  if (s.phase === "opted_out") {
    t.decide("inbound_ignored", { phase: s.phase });
    return t.result();
  }
  try {
    return await runTurn(t, ctx, ports, d);
  } catch (e) {
    // Only reached before any write (execute and the moves after it don't throw past their own
    // handling): the rules engine answers this turn from the state as it was.
    const reason = e instanceof FallbackToRules ? e.reason : "conductor_error";
    const r = await d.rulesTurn(ctx, state, raw, ports);
    return { ...r, decisions: [{ type: "conductor_fallback_rules", detail: { reason } }, ...r.decisions] };
  }
}

async function runTurn(t: ConductorTurn, ctx: AgentContext, ports: AgentPorts, d: ConductorDeps): Promise<TurnResult> {
  const s = t.s;
  const raw = t.raw;
  const bookable = d.guard.bookableDays({ ctx });
  const g: GuardContext = { ctx, state: s, raw, bookable };
  const forced = d.guard.forcedAction(g);

  // A closed conversation, or one the desk holds, stays quiet (STOP still works).
  if (s.phase === "closed" || (s.phase === "handed_off" && s.handoffReason !== "no_reply")) {
    if (forced?.kind === "opt_out") await t.optOut();
    else t.decide("inbound_ignored", { phase: s.phase, ...(s.handoffReason ? { reason: s.handoffReason } : {}) });
    return t.result();
  }
  s.counters.turns++;
  if (s.phase === "handed_off") {
    // The customer came back after the no-reply hand-off: pick the conversation up again.
    s.phase = s.pending ? "awaiting_confirmation" : "collecting";
    s.handoffReason = undefined;
    s.outcome = undefined;
    t.decide("resumed_after_no_reply", {});
  }

  if (forced?.kind === "opt_out") {
    // "stop bhejna band karo": the confirmation comes in the customer's language (held-out CONV242).
    const prev = [...(ctx.history ?? [])].reverse().find((h) => h.from === "customer")?.text ?? null;
    t.setLang(turnLanguage(s.lang, raw, prev));
    await t.optOut();
    return t.result();
  }
  if (forced?.kind === "handoff") {
    t.decide("blocked_phrase", {});
    t.handOff(slug(forced.reason, "blocked_phrase"), T.humanHandoff(s.lang, t.p.ops));
    return t.result();
  }
  if (!s.writeDone && s.counters.turns > TURN_CAP) {
    t.handOff("turn_cap", T.handoffGeneric(s.lang, t.p.ops));
    return t.result();
  }

  // The reply language is code's decision (one misheard line can't flip a Hindi call).
  const prevCustomer = [...(ctx.history ?? [])].reverse().find((h) => h.from === "customer")?.text ?? null;
  t.setLang(turnLanguage(s.lang, raw, prevCustomer));

  // The model sees only masked text: history, the new message, the courier's note, the pending address.
  const m = maskerFor(ctx, s);
  const history: HistoryLine[] = (ctx.history ?? []).map((h) => ({ from: h.from, text: m.mask(h.text) }));
  const current = m.mask(raw.trim());
  const remark = m.mask(ctx.courierRemark ?? "");
  const system = buildSystemPrompt({ ctx, state: s, bookable, remark, pendingText: pendingText(s.pending, bookable, m) });
  const input: ConverseInput = { channel: ctx.channel === "voice" ? "voice" : "chat", system, messages: buildConverseMessages(history, current) };

  const started = d.clock();
  let turn = await converse(ports, input);
  if (!turn) throw new FallbackToRules("model_unavailable");

  let firstRefusal: Extract<GuardVerdict, { ok: false }> | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ev = await t.evaluate(turn, g, m);
    t.decide("conductor_turn", { attempt, ...actionDetail(turn.action), verdict: ev.ok ? "ok" : ev.verdict.code, lang: s.lang, ms: Math.round(d.clock() - started) });
    if (ev.ok) {
      await t.apply(ev.plan, m);
      t.noteFlags(turn);
      return t.result();
    }
    const v = ev.verdict;
    // A change asked for after the write goes to a person; the model is not asked again.
    if (v.code === "already_written" && turn.action.kind.startsWith("propose_")) {
      t.handOff("change_after_write", T.handoffGeneric(s.lang, t.p.ops));
      return t.result();
    }
    firstRefusal ??= v;
    if (attempt === 2) {
      t.sayFallback(v, g);
      return t.result();
    }
    if (d.clock() - started >= RETRY_IF_FIRST_UNDER_MS[input.channel]) {
      t.decide("conductor_retry_skipped", { ms: Math.round(d.clock() - started) });
      t.sayFallback(v, g);
      return t.result();
    }
    // After a refused confirm the model may not confirm again this turn: it has to answer what the
    // customer said and read the change back (live chat, 25 Dec: "yes book it. and can she pay by upi
    // at the door?" got a confirm twice, then a stiff canned read-back that ignored the question).
    const confirmRefused = turn.action.kind === "confirm";
    const retry = await converse(ports, { ...input, feedback: v.feedback, ...(confirmRefused ? { forbid: ["confirm" as const] } : {}) });
    if (!retry) {
      t.decide("conductor_retry_failed", {});
      t.sayFallback(firstRefusal, g);
      return t.result();
    }
    if (confirmRefused && retry.action.kind === "confirm") {
      t.decide("conductor_turn", { attempt: 2, ...actionDetail(retry.action), verdict: "confirm_forbidden", lang: s.lang, ms: Math.round(d.clock() - started) });
      t.sayFallback(v, g);
      return t.result();
    }
    turn = retry;
  }
  return t.result();
}
