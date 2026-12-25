// Combines the rule-based reading of a message with the LLM's reading.
//
// ARBITRATION POLICY (llm_first). Also documented in eval/README.md; tests in tests/agent.arbitrate.test.ts.
//  1. Deterministic first, always: the rules run on every message. STOP / opt-out found by the
//     rules ends the turn before any LLM call. Pincode digits, IST date maths, the window / Sunday /
//     past-slot rules and the promise guard on outgoing text are code, never the model.
//  2. Meaning comes from the LLM: intents, refusal vs acceptance, prepaid, abuse, off-topic, asks
//     for a person, status questions, greetings, change requests.
//     - opt-out: the rules' STOP wins. An LLM-only opt-out counts when confident (>= 0.7) and the
//       rules did not read the message as abuse ("stop wasting my time" stays abuse, never opt-out).
//     - "is this a bot?" is OR-ed (rules or LLM): disclosing automation is always safe.
//     - when the LLM is unsure (confidence < 0.6) a rules flag it lacks is kept.
//  3. Yes / no: only read when it can answer something: a pending read-back, or a yes/no question
//     the bot asked (still want it? prepaid or slot? ...). Otherwise an LLM "yes" is ignored and
//     recorded (it could never cause a write anyway: writes only follow a read-back). A bare token
//     the rules read with certainty ("👍", "ok", "no") keeps the rules' reading.
//  4. Day: when the rules found exactly one explicit day and the message has no correction or
//     negation ("not tomorrow, day after"), the rules win; otherwise the LLM's day wins. The LLM
//     returns a relative day, weekday or calendar date; code turns it into a date and applies the
//     window / Sunday / past-slot rules. Slot (time of day) is meaning: the LLM wins when confident
//     ("after 6" = evening); otherwise the rules' slot stands.
//  5. Address: the LLM returns placeholder-bearing strings; they are unmasked locally and kept only
//     when every word they contain appears in the customer's own text (no invented text). The
//     rules' pincode digits always win; a complete line1 parsed by the rules wins; the LLM fills
//     what the rules missed (line1, landmark, city, pincode).
//  6. Language: script (Devanagari, Tamil) decides; a message too short to tell ("ok", "👍") keeps
//     the conversation's language; for other Roman text a confident rules guess stands, otherwise
//     the LLM's label is used (Roman "hi" is Hinglish; Roman Tamil gets Tamil replies).
//  7. If the LLM call fails, times out or returns bad JSON, the rules' reading stands (logged).
// hybrid = the earlier design: the LLM is asked only when the rules are unsure, and merged as below
// in mergeHybrid.

import type { Lang } from "@/lib/brands/config";
import type { Slot } from "@/lib/tms/types";
import { isAddressish, isCompleteLine1, type Understanding } from "./nlu";
import type { ParsedAddress } from "./nlu/address";
import { detectLanguage } from "./nlu/lang";
import { extractSlot, type DayRef } from "./nlu/slots";
import { countDevanagari, countTamil, normalizeDigits } from "./nlu/text";
import type { Intent, LlmAddress, LlmUnderstanding, OpenQuestion, PendingAction, Phase } from "./types";

const WEEKDAY_INDEX: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

/** Questions a bare yes/no can answer. */
export const YES_NO_QUESTIONS: OpenQuestion[] = ["confirm", "still_want", "prepaid_or_slot", "reattempt_or_return", "pincode_or_return"];

export interface ArbitrationContext {
  text: string;
  /** Placeholder -> original value, from maskPii. */
  map: Record<string, string>;
  phase: Phase;
  openQuestion: OpenQuestion;
  pending: PendingAction["type"] | null;
}

export interface Arbitration {
  u: Understanding;
  /** Where rules and LLM disagreed and who won; goes on the timeline as structured fields only. */
  notes: string[];
}

// ------------------------------------------------------------------ helpers

const CORRECTION = /\b(not|no|nahi|nahin|nhi|na|instead|actually|rather|but|change|make it|kar do|wait|sorry|lekin|par|nope)\b|नहीं|नही|बल्कि|लेकिन|இல்லை|வேண்டாம்|பதிலாக/iu;
const SEGMENT_SPLIT = /[,.;!?\n।]+|\b(?:not|nahi|nahin|nhi|but|instead|actually|rather|lekin|par|or|ya)\b|नहीं|लेकिन|या|இல்லை|அல்லது/iu;

/** How many separate day / slot mentions a message has (one per clause). */
export function mentionCounts(text: string): { days: number; slots: number } {
  let days = 0;
  let slots = 0;
  for (const seg of normalizeDigits(text).split(SEGMENT_SPLIT)) {
    if (!seg || !seg.trim()) continue;
    const x = extractSlot(seg);
    if (x.day) days++;
    if (x.slot) slots++;
  }
  return { days, slots };
}

export function llmDayRef(r: LlmUnderstanding): DayRef | null {
  if (r.dayOffset !== null && r.dayOffset !== undefined) return { kind: "offset", offset: r.dayOffset };
  if (r.weekday) return { kind: "weekday", weekday: WEEKDAY_INDEX[r.weekday], next: !!r.nextWeek };
  if (r.explicitDate) return { kind: "date", day: r.explicitDate.day, month: r.explicitDate.month };
  return null;
}

const PLACEHOLDER = /<[A-Z]+_\d+>/g;

function norm(s: string): string {
  return normalizeDigits(s).toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Unmasks one field the model returned. Null when it names an unknown placeholder or carries a word
 * that is not in the customer's text (the model may not add facts).
 */
export function unmaskField(value: string | null | undefined, map: Record<string, string>, original: string): string | null {
  if (!value || !value.trim()) return null;
  let unknown = false;
  const out = value.replace(PLACEHOLDER, (ph) => {
    if (!(ph in map)) unknown = true;
    return map[ph] ?? ph;
  });
  if (unknown) return null;
  const text = norm(original);
  const cleaned = out.trim().replace(/^[\s,.;:\-–]+|[\s,.;:\-–।]+$/gu, "");
  if (!cleaned) return null;
  // Every word must come from the customer's message.
  const words = norm(cleaned).split(/[\s,]+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
  if (!words.every((w) => text.includes(w))) return null;
  // Prefer the exact span as typed (keeps the customer's punctuation and casing).
  const flat = original.replace(/\s+/g, " ").trim();
  const want = cleaned.replace(/\s+/g, " ");
  const idx = flat.toLowerCase().indexOf(want.toLowerCase());
  if (idx >= 0) return flat.slice(idx, idx + want.length);
  // Rebuild from the first to the last placeholder value as they stand in the text.
  const vals = [...value.matchAll(PLACEHOLDER)].map((m) => map[m[0]]).filter(Boolean);
  if (vals.length >= 2) {
    const src = original;
    const start = src.indexOf(vals[0]);
    const lastVal = vals[vals.length - 1];
    const end = start >= 0 ? src.indexOf(lastVal, start) : -1;
    if (start >= 0 && end >= start) {
      const span = src.slice(start, end + lastVal.length).trim();
      if (span.length <= cleaned.length * 2 + 10) return span;
    }
  }
  return cleaned;
}

function unmaskPincode(value: string | null, map: Record<string, string>, original: string, rulesPin: string | null): string | null {
  if (rulesPin) return rulesPin; // digits are code's job
  if (!value) return null;
  const v = value.replace(PLACEHOLDER, (ph) => map[ph] ?? "");
  const digits = normalizeDigits(v).replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 7) return null;
  return normalizeDigits(original).replace(/\D/g, " ").split(/\s+/).includes(digits) || normalizeDigits(original).includes(digits) ? digits : null;
}

/** True when `outer` is `inner` plus only filler (no digits, no street/house words) before or after it. */
function onlyFillerAround(outer: string, inner: string): boolean {
  const i = outer.toLowerCase().indexOf(inner.toLowerCase());
  if (i < 0) return false;
  // Only a lead-in counts ("sahi wala: Flat 302, ..."). Words after the model's span are usually an
  // area it moved to the city field ("..., Andheri East"); the rules already drop joined instructions.
  if (outer.slice(i + inner.length).replace(/[\s,.:;\-–]+/g, "")) return false;
  const rest = outer.slice(0, i).replace(/[\s,.:;\-–]+/g, " ").trim();
  // "Ghar" before "no 22" is the house word, not filler: the model's span lost it.
  if (HOUSE_WORD.test(rest)) return false;
  return !!rest && !/\d/.test(rest) && !isAddressish(rest);
}

const HOUSE_WORD = /(?<![\p{L}])(flat|house|ghar|makan|makaan|mkn|plot|door|room|shop|h\.?\s?no|hno|unit|apt|bldg|building|मकान|घर|फ्लैट|फ़्लैट|प्लॉट|வீடு|கதவு|பிளாட்)(?![\p{L}])/iu;

function mergeAddress(rules: ParsedAddress | null, llm: LlmAddress, ctx: ArbitrationContext, notes: string[]): ParsedAddress | null {
  const line1 = unmaskField(llm.line1, ctx.map, ctx.text);
  const landmark = unmaskField(llm.landmark, ctx.map, ctx.text);
  const city = unmaskField(llm.city, ctx.map, ctx.text);
  const pincode = unmaskPincode(llm.pincode, ctx.map, ctx.text, rules?.pincode ?? null);
  if (llm.line1 && !line1) notes.push("llm_line1_rejected");
  const base: ParsedAddress = rules ? { ...rules } : { line1: null, landmark: null, noLandmark: false, pincode: null, city: null };
  if (line1 && !isCompleteLine1(base.line1) && (isAddressish(line1) || !base.line1)) {
    if (base.line1 && base.line1 !== line1) notes.push("line1_from_llm");
    base.line1 = line1;
  } else if (line1 && base.line1 && line1 !== base.line1 && isCompleteLine1(line1) && onlyFillerAround(base.line1, line1)) {
    // The rules kept a filler lead-in or tail ("sahi wala: Flat 302, ..."); the model's span is the
    // same address without it.
    notes.push("line1_trimmed_by_llm");
    base.line1 = line1;
  }
  if (!base.landmark && landmark && !base.noLandmark && landmark !== base.line1) base.landmark = landmark;
  if (!base.city && city) base.city = city;
  if (!base.pincode && pincode) {
    base.pincode = pincode;
    notes.push("pincode_from_llm");
  }
  const empty = !base.line1 && !base.landmark && !base.pincode && !base.noLandmark && !base.city;
  return empty ? null : base;
}

function isBareConfirmation(u: Understanding, text: string): boolean {
  if (u.yes === u.no) return false;
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= 3 && !u.day && !u.slot && !u.prepaid && !u.refusal && !u.address && !u.discountAsk && !u.askHuman && !u.offTopic;
}

function intentsOf(u: Understanding): Intent[] {
  const out: Intent[] = [];
  if (u.optOut) out.push("opt_out");
  if (u.abuse) out.push("abuse");
  if (u.askHuman) out.push("ask_human");
  if (u.askBot) out.push("ask_bot");
  if (u.discountAsk) out.push("discount_or_refund_ask");
  if (u.refusal) out.push(u.refusal.kind === "never_ordered" ? "never_ordered" : u.refusal.kind === "return" ? "return" : "refuse");
  if (u.prepaid) out.push("want_prepaid");
  if (u.address?.line1 || u.address?.landmark || u.addressChange) out.push("provide_address");
  if (u.address?.pincode) out.push("provide_pincode");
  if (u.day || u.slot) out.push("provide_slot");
  if (u.accept) out.push("accept_delivery");
  if (u.yes) out.push("confirm_yes");
  if (u.no) out.push("confirm_no");
  if (u.statusQuestion) out.push("status_question");
  if (u.greeting) out.push("greeting");
  if (u.thanks) out.push("thanks");
  if (u.offTopic) out.push("off_topic");
  if (u.hedge) out.push("hedge");
  if (u.complaint) out.push("complaint");
  if (u.orderQuestion) out.push("order_question");
  return out.length || u.hubPickup || u.whyContact || u.courierCall || u.excuse || u.asap ? out : ["unclear"];
}

const EN_FUNCTION_WORDS = new Set(
  "i i'm im me my you your it its is are was be the a an to and or but so of on in at for with this that will can could would please pls not no yes from by after before till until there here we us our".split(" "),
);

function englishEvidence(text: string): number {
  return text.toLowerCase().split(/[^a-z']+/).filter((w) => EN_FUNCTION_WORDS.has(w)).length;
}

function languageOf(u: Understanding, r: LlmUnderstanding, text: string): Lang | null {
  if (countTamil(text) >= 2 || countDevanagari(text) >= 2) return u.lang; // script decides
  const guess = detectLanguage(text);
  // Too short to tell ("ok", "seri", "👍"): keep the conversation's language, whatever the model says.
  if (!guess.lang) return u.lang;
  // "en" from word count alone is weak for Roman Tamil / Hinglish ("cash illa, online pay panren"):
  // trust it only with some English function words in the message.
  if (guess.confidence >= 0.85 && (guess.lang !== "en" || englishEvidence(text) >= 2 || !r.language)) return guess.lang;
  if (!r.language) return u.lang;
  if (r.language === "hi") return "hinglish"; // Roman-script Hindi is Hinglish
  return r.language;
}

// ------------------------------------------------------------------ llm_first

export function arbitrate(u: Understanding, r: LlmUnderstanding, ctx: ArbitrationContext): Arbitration {
  const notes: string[] = [];
  const sure = r.confidence >= 0.6;
  const m: Understanding = { ...u };

  // Opt-out: rules authoritative; LLM-only opt-out needs confidence and no abuse reading.
  if (!u.optOut && r.optOut) {
    if (r.confidence >= 0.7 && !u.abuse && !r.abuse) {
      m.optOut = true;
      notes.push("opt_out_from_llm");
    } else notes.push("llm_opt_out_ignored");
  }
  // The model heard "stop" where the rules heard an insult: it stays abuse (closed politely, no opt-out).
  const abuseNotStop = u.abuse && r.optOut && !m.optOut;

  // Meaning from the LLM (rules flag kept only when the LLM is unsure).
  const pick = (llm: boolean, rules: boolean) => llm || (!sure && rules);
  // Severe abuse the rules found (slurs, threats, strong profanity) stands whatever the model says.
  m.abuse = pick(r.abuse, u.abuse) || abuseNotStop || u.abuseLevel === "severe";
  m.askHuman = pick(r.asksHuman, u.askHuman);
  m.askBot = r.asksBot || u.askBot;
  m.discountAsk = pick(r.discountAsk, u.discountAsk);
  m.offTopic = pick(r.offTopic, u.offTopic);
  m.statusQuestion = pick(r.intents.includes("status_question"), u.statusQuestion);
  m.greeting = pick(r.intents.includes("greeting"), u.greeting);
  m.thanks = pick(r.intents.includes("thanks"), u.thanks);
  m.change = pick(r.changeRequest, u.change);
  m.prepaid = pick(r.wantsPrepaid, u.prepaid);
  // The customer names prepaid ("online kar deta hu, link bhejo") while a slot read-back waits: the
  // rules' reading is kept, so the model's plain "yes" can't confirm the old choice instead.
  const prepaidNewChoice = !m.prepaid && u.prepaid && !!ctx.pending && ctx.pending !== "prepaid" && !r.refuses && !r.wantsReturn;
  if (prepaidNewChoice) m.prepaid = true;
  // "Address change karna hai": the model says provide_address with no pieces yet. Keep the intent,
  // so the agent asks for the address instead of calling the message unclear.
  m.addressChange = pick(r.intents.includes("provide_address") || r.intents.includes("provide_pincode"), u.addressChange);
  m.accept = pick(r.acceptsDelivery, u.accept);
  // Safety flags are OR-ed: a hedge from either reader blocks a yes (and any write this turn);
  // a complaint from either reader gets an apology first.
  m.hedge = u.hedge || !!r.hedge;
  // ...except that an excuse ("I was in a meeting, couldn't pick up") or a confused "why are you
  // calling?" is not a complaint when the rules see no blame in it: no apology for our fault there.
  m.complaint = u.complaint || (!!r.complaint && !u.excuse && !u.whyContact);
  if (r.complaint && !m.complaint) notes.push(u.excuse ? "complaint_is_excuse" : "complaint_is_why_contact");
  // "Kitni jaldi la sakte ho? Kya din tha?" asks for the earliest day, answered by the read-back itself.
  m.orderQuestion = u.orderQuestion || (!!r.orderQuestion && !u.asap);
  if (m.orderQuestion && m.offTopic && !r.offTopic) m.offTopic = false;
  // "Can I pick it up from your hub?" is a question about the delivery, answered honestly: not
  // off-topic, and not a request for a person unless the rules also heard one.
  if (u.hubPickup || u.whyContact || u.courierCall || u.scamWorry) {
    if (m.offTopic || (m.askHuman && !u.askHuman)) notes.push(u.whyContact ? "why_contact_answered" : u.courierCall ? "courier_call_answered" : "hub_pickup_not_handoff");
    m.offTopic = false;
    m.askHuman = u.askHuman;
  }
  if (r.neverOrdered) m.refusal = { kind: "never_ordered", strong: true };
  else if (r.wantsReturn) m.refusal = { kind: "return", strong: true };
  else if (r.refuses) m.refusal = { kind: "no_longer", strong: false };
  else m.refusal = sure ? null : u.refusal;
  if (m.accept && !r.neverOrdered && !r.wantsReturn && !r.refuses) m.refusal = null;
  const flagNotes: [string, boolean, boolean, boolean][] = [
    ["abuse", r.abuse, u.abuse, m.abuse],
    ["ask_human", r.asksHuman, u.askHuman, m.askHuman],
    ["prepaid", r.wantsPrepaid, u.prepaid, m.prepaid],
    ["refusal", r.neverOrdered || r.wantsReturn || r.refuses, !!u.refusal, !!m.refusal],
  ];
  for (const [name, llm, rules, final] of flagNotes) if (llm !== rules) notes.push(`${name}:${final === llm ? "llm" : prepaidNewChoice && name === "prepaid" ? "rules_new_choice" : "rules"}`);

  // Yes / no.
  const canAnswer = ctx.pending !== null || YES_NO_QUESTIONS.includes(ctx.openQuestion);
  if (!canAnswer) {
    if (r.confirmation !== "none") notes.push("llm_confirmation_ignored");
  } else if (isBareConfirmation(u, ctx.text)) {
    if ((r.confirmation === "yes") !== u.yes || (r.confirmation === "no") !== u.no) notes.push("confirmation_rules_bare_token");
  } else if (r.confirmation === "yes" && !u.yes && ctx.text.trim().split(/\s+/).length <= 2) {
    // A one- or two-word reply the rules don't know as a yes ("ம்ம்", "acha?") never confirms a write
    // on the model's word alone.
    notes.push("llm_yes_short_unrecognised");
    m.yes = false;
  } else if (r.confirmation === "yes") {
    m.yes = true;
    m.no = false;
  } else if (r.confirmation === "no") {
    m.no = true;
    m.yes = false;
  } else if (sure) {
    if (u.yes || u.no) notes.push("confirmation_dropped_by_llm");
    m.yes = false;
    m.no = false;
  }

  if (m.hedge && m.yes) {
    m.yes = false;
    notes.push("yes_dropped_hedge");
  }

  // Day and slot.
  const counts = mentionCounts(ctx.text);
  const corrected = CORRECTION.test(ctx.text);
  const llmDay = llmDayRef(r);
  if (llmDay && u.day && JSON.stringify(llmDay) !== JSON.stringify(u.day) && !(counts.days <= 1 && !corrected)) {
    m.day = llmDay;
    notes.push("day_from_llm");
  } else if (llmDay && !u.day) {
    m.day = llmDay;
    notes.push("day_llm_only");
  } else if (!llmDay && u.day && r.offTopic && !r.slot && sure) {
    m.day = null;
    notes.push("day_dropped_off_topic");
  }
  // A time of day is meaning ("after 6" = evening, "mornings are bad, after 1" = afternoon): the
  // LLM wins when confident; the rules' slot stands when the LLM is unsure or gives none.
  const rSlot: Slot | null = r.slot;
  if (rSlot && u.slot && rSlot !== u.slot && (sure || !(counts.slots <= 1 && !corrected))) {
    m.slot = rSlot;
    notes.push("slot_from_llm");
  } else if (rSlot && !u.slot) {
    m.slot = rSlot;
    notes.push("slot_llm_only");
  }
  m.anySlot = u.anySlot || r.anySlot;

  // Address.
  const wantsAddress = r.address && (r.intents.includes("provide_address") || r.intents.includes("provide_pincode") || ["address", "pincode", "pincode_or_return", "change_what"].includes(ctx.openQuestion) || !!u.address);
  if (r.address && wantsAddress) m.address = mergeAddress(u.address, r.address, ctx, notes);
  else if (r.address) notes.push("llm_address_ignored");

  m.lang = languageOf(u, r, ctx.text);
  if (m.lang !== u.lang) notes.push("language_from_llm");

  m.intents = intentsOf(m);
  m.confidence = m.intents.includes("unclear") ? Math.min(0.4, r.confidence) : Math.max(0.6, r.confidence);
  return { u: m, notes };
}

// ------------------------------------------------------------------ hybrid (LLM only when rules are unsure)

export function mergeHybrid(u: Understanding, r: LlmUnderstanding): Understanding {
  const m: Understanding = { ...u, intents: [...u.intents.filter((i) => i !== "unclear"), ...r.intents], confidence: 0.7 };
  if (r.optOut && !u.abuse && !r.abuse) m.optOut = true;
  if (r.abuse) m.abuse = true;
  if (r.asksHuman) m.askHuman = true;
  if (r.asksBot) m.askBot = true;
  if (r.discountAsk) m.discountAsk = true;
  if (r.offTopic) m.offTopic = true;
  if (r.confirmation === "yes" || r.intent === "confirm_yes") {
    m.yes = true;
    m.no = false;
  }
  if (r.confirmation === "no" || r.intent === "confirm_no") {
    m.no = true;
    m.yes = false;
  }
  if (r.wantsPrepaid) m.prepaid = true;
  if (r.intents.includes("provide_address") || r.intents.includes("provide_pincode")) m.addressChange = true;
  if (r.neverOrdered) m.refusal = { kind: "never_ordered", strong: true };
  else if (r.wantsReturn) m.refusal = { kind: "return", strong: true };
  else if (r.refuses) m.refusal = { kind: "no_longer", strong: false };
  if (r.acceptsDelivery) m.accept = true;
  if (r.hedge) m.hedge = true;
  if (r.complaint) m.complaint = true;
  if (r.orderQuestion) m.orderQuestion = true;
  if (m.hedge) m.yes = false;
  if (r.intents.includes("status_question")) m.statusQuestion = true;
  if (r.intents.includes("greeting")) m.greeting = true;
  if (r.intents.includes("thanks")) m.thanks = true;
  const d = llmDayRef(r);
  if (d) m.day = d;
  if (r.slot) m.slot = r.slot;
  if (r.anySlot) m.anySlot = true;
  if (!m.lang && r.language) m.lang = r.language;
  return m;
}
