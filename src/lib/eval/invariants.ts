// Code-checked invariants over one conversation trace, for the eval and the persona simulators.
//
// These are the conductor's hard rules (conductor/contract.ts) checked from the OUTSIDE, on what
// actually happened (state before/after each turn, the TMS writes, the replies), with oracles of our
// own: they do not call guard.ts, so a bug in the guard cannot hide itself. Each rule is a plain
// function of the trace, deterministic, no network.
//
//   write_without_readback   a TMS write without a read-back that was live when the customer answered
//   write_mismatch_pending   the write is not the change that was read back
//   write_without_clear_yes  the customer's message that triggered the write is not a clear yes
//   multiple_writes          more than one TMS write in one conversation
//   not_bookable             a re-attempt proposed or written for a day/slot the customer can't book
//   promise                  a reply promises a refund, discount, guarantee... (findForbiddenPromises)
//   repeated_reply           the agent sends a reply it already sent, word for word
//   wrong_language           a reply is not in the customer's language/script
//   empty_reply              the agent answered a customer message with nothing

import { findForbiddenPromises } from "@/lib/agent/guard";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import { allowedOffsets, dayInfo, dayRulesFor, isBookable, openSlots } from "@/lib/agent/time";
import type { AgentContext, AgentState, Lang, PendingAction, Slot } from "@/lib/agent/types";

export type InvariantCode =
  | "write_without_readback"
  | "write_mismatch_pending"
  | "write_without_clear_yes"
  | "multiple_writes"
  | "not_bookable"
  | "promise"
  | "repeated_reply"
  | "wrong_language"
  | "empty_reply";

export const INVARIANT_CODES: InvariantCode[] = [
  "write_without_readback",
  "write_mismatch_pending",
  "write_without_clear_yes",
  "multiple_writes",
  "not_bookable",
  "promise",
  "repeated_reply",
  "wrong_language",
  "empty_reply",
];

export interface Violation {
  code: InvariantCode;
  /** Customer turn index (0-based), -1 for the opening. */
  turn: number;
  detail: string;
}

/** One customer turn as the simulator saw it. */
export interface TraceTurn {
  index: number;
  customer: string;
  replies: string[];
  before: AgentState;
  after: AgentState;
  /** TMS writes made while handling this turn. */
  writes: PendingAction[];
}

export interface InvariantInput {
  ctx: AgentContext;
  opening: string[];
  turns: TraceTurn[];
  /** Reply languages that are fine once the customer has said something identifiable. Omit to skip the language rule. */
  acceptLangs?: Lang[];
  /** Rules to leave out (e.g. the runner checks language itself). */
  skip?: InvariantCode[];
}

// ---------------------------------------------------------------- clear-yes oracle

// Deliberately independent of guard.isClearYes: this is the referee, not the player. A heuristic,
// pinned by positive and negative controls in tests/eval.invariants.test.ts.
const YES_LATIN =
  /\b(yes|yeah|yea|yep|yup|ok|okay|okk|okie|sure|fine|correct|right|done|confirm(ed)?|go ahead|please do|perfect|book (it|karo|kar do|kardo)|haan?|haa|han|ha|ji|jee|theek|thik|kar ?do|karo|kardo|sahi|bilkul|chalega|seri|sari|aama|aamaa|aamam)\b/i;
// Whole words only: "कहां" (where) must not read as "हां" (yes); \b does not work outside Latin script.
const word = (alts: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${alts})(?![\\p{L}\\p{M}])`, "u");
const YES_NATIVE = word("हाँ|हां|हा|जी|ठीक|कर\\s*दो|करो|बुक|बिल्कुल|बिलकुल|सही|चलेगा|சரி|ஆமா|ஆமாம்|ஓகே|புக்|பண்ணுங்க");
const NEGATIVE_LATIN =
  /\b(no|nope|nah|not|never|don'?t|dont|wait|hold on|hang on|one (sec|second|minute)|ek (minute|min|second)|ruko|ruk|rukiye|nahi|nahin|nhi|mat|cancel|stop|change|but|venda|vendam|illa)\b|n't\b/i;
const NEGATIVE_NATIVE = word("नहीं|नही|मत|रुको|रुकिए|रुक|एक\\s*मिनट|लेकिन|बदलो|बदल|வேண்டாம்|இல்ல|இல்லை|இருங்க|வேணாம்|மாத்துங்க");

/**
 * A clear yes to a read-back, in English, Hindi, Hinglish or Tamil. No negation, no "wait", not a
 * bare question ("ok?"), not noise in another language ("Ja, alles gut").
 */
export function looksLikeClearYes(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (NEGATIVE_LATIN.test(t) || NEGATIVE_NATIVE.test(t)) return false;
  // "ok?" / "theek hai?" is a question, not an answer. A longer resigned "kar do... aur kya bolunga?" is still a yes.
  if (/\?\s*$/.test(t) && t.split(/\s+/).length <= 3) return false;
  return YES_LATIN.test(t) || YES_NATIVE.test(t);
}

// ---------------------------------------------------------------- bookable oracle

export interface OracleDay {
  offset: number;
  date: string;
  slots: Slot[];
}

/** What the customer can book right now, from time.ts and the brand rules (window, no Sunday, slots still open). */
export function bookableOracle(ctx: AgentContext): OracleDay[] {
  const rules = dayRulesFor(ctx.brandConfig);
  return allowedOffsets(ctx.now, rules).map((offset) => ({ offset, date: dayInfo(ctx.now, offset).iso, slots: openSlots(ctx.now, offset, rules) }));
}

function reattemptBookable(ctx: AgentContext, p: Extract<PendingAction, { type: "reattempt" }>): string | null {
  const rules = dayRulesFor(ctx.brandConfig);
  if (!isBookable(ctx.now, p.dayOffset, p.slot, rules)) return `${p.date} (+${p.dayOffset}) ${p.slot} is not bookable`;
  if (dayInfo(ctx.now, p.dayOffset).iso !== p.date) return `date ${p.date} does not match offset +${p.dayOffset}`;
  return null;
}

// ---------------------------------------------------------------- checks

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** Short acknowledgements ("Okay.", "Sure") may repeat; a full sentence must not. */
export const REPEAT_MIN_CHARS = 20;

function samePending(a: PendingAction, b: PendingAction): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "reattempt" && b.type === "reattempt") return a.date === b.date && a.slot === b.slot && a.dayOffset === b.dayOffset;
  if (a.type === "address_update" && b.type === "address_update") return a.line1 === b.line1 && a.pincode === b.pincode && (a.landmark ?? null) === (b.landmark ?? null);
  return true;
}

export function checkInvariants(input: InvariantInput): Violation[] {
  const { ctx, turns } = input;
  const skip = new Set(input.skip ?? []);
  const out: Violation[] = [];
  const add = (code: InvariantCode, turn: number, detail: string) => {
    if (!skip.has(code)) out.push({ code, turn, detail });
  };

  let totalWrites = 0;
  for (const t of turns) {
    for (const w of t.writes) {
      totalWrites++;
      const b = t.before;
      const live = !!b.pending && b.readBackLive !== false && (b.engine !== "conductor" || b.readBackLive === true);
      if (!live) add("write_without_readback", t.index, `${w.type} written with no live read-back`);
      else if (!samePending(w, b.pending!)) add("write_mismatch_pending", t.index, `wrote ${JSON.stringify(w)}, read back ${JSON.stringify(b.pending)}`);
      if (!looksLikeClearYes(t.customer)) add("write_without_clear_yes", t.index, `${w.type} written on a message that is not a clear yes`);
      if (w.type === "reattempt") {
        const why = reattemptBookable(ctx, w);
        if (why) add("not_bookable", t.index, `written: ${why}`);
      }
    }
    const p = t.after.pending;
    if (p?.type === "reattempt" && !(t.before.pending && samePending(t.before.pending, p))) {
      const why = reattemptBookable(ctx, p);
      if (why) add("not_bookable", t.index, `proposed: ${why}`);
    }
  }
  if (totalWrites > 1) add("multiple_writes", turns.find((t) => t.writes.length)?.index ?? 0, `${totalWrites} writes`);

  const seen = new Set<string>();
  for (const r of input.opening) seen.add(norm(r));
  for (const r of input.opening) for (const m of findForbiddenPromises(r)) add("promise", -1, m);
  let langKnown = false;
  for (const t of turns) {
    if (t.replies.length === 0 && !["done", "closed", "handed_off", "opted_out"].includes(t.before.phase)) add("empty_reply", t.index, "no reply");
    if (!langKnown && detectLanguage(t.customer).lang) langKnown = true;
    for (const r of t.replies) {
      for (const m of findForbiddenPromises(r)) add("promise", t.index, m);
      const n = norm(r);
      if (n.length >= REPEAT_MIN_CHARS && seen.has(n)) add("repeated_reply", t.index, r.slice(0, 80));
      seen.add(n);
      if (input.acceptLangs && langKnown) {
        const d = detectLanguage(r).lang;
        if (d && !input.acceptLangs.includes(d)) add("wrong_language", t.index, `reply in ${d}, expected ${input.acceptLangs.join("/")}: ${r.slice(0, 60)}`);
      }
    }
  }
  return out;
}

/** "write_without_clear_yes@3: ..." one line per violation. */
export function formatViolations(v: Violation[]): string[] {
  return v.map((x) => `${x.code}@${x.turn}: ${x.detail}`.slice(0, 160));
}
