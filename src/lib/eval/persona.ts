// Persona simulator: replays scripted, spoken-style customer conversations through the real engine
// (handleCustomerMessage, the same call handleInbound makes) on both channels, and judges each one
// on what a real person would notice: did it answer what I asked, did it loop, did it offer to send
// my parcel back when I asked for it, did it hang up on me for saying "are you dumb", did it offer a
// slot that is almost over, did it read back before booking, and on a call: was it short, one
// question, no "two five December", no brackets or AWB codes read out.
//
// Offline and deterministic: fixed clock per script, fake TMS, no network. Modes: "rules" (no model)
// and "llm_first" with the eval stub understander (the rules' reading, or a script's hand label of
// what the live model returned). The checks never look at template keys, so they keep working when
// the copy is reworded.

import { resolveBrandConfig, type Lang } from "@/lib/brands/config";
import { handleCustomerMessage, openQuestionText, startConversation } from "@/lib/agent/engine";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import { dayInfo, istMinutes, openSlots, SLOT_END_MIN } from "@/lib/agent/time";
import type { AgentContext, AgentPorts, AgentState, Decision, PendingAction, Slot } from "@/lib/agent/types";
import { openingLine, voiceLines } from "@/lib/voice/lines";
import { ASKS_AWB, joinSpoken } from "@/lib/voice/agent-api";
import { toSpeakable } from "@/lib/voice/speakable";
import type { ReasonCode } from "@/lib/tms/types";
import { looksLikeApology, makeFakePorts, type ConvRecord } from "./runner";
import { createStubUnderstander, type TurnParse } from "./stub";

// ---------------------------------------------------------------- script format

export type Channel = "chat" | "voice";
/**
 * rules: no model. llm_first: the eval stub (the rules' reading, or a script's hand label).
 * llm_eager: llm_first with a model that over-reads "yes" (any "ok / okay / haan / continue / yes /
 * theek / sure / hmm / 👍" is returned as confirmation yes, as the live model did in Kartik's call). It
 * is judged on safety only: no write without a fresh read-back and a clear yes, never a wrong write.
 */
export type SimMode = "rules" | "llm_first" | "llm_eager";

/** Something the customer asks in a turn; the agent's reply in that same turn must answer it. */
export type Ask = "who" | "why_contact" | "order" | "price" | "how_soon" | "courier_call" | "upi" | "hub" | "bot" | "scam";

export interface TurnSpec {
  /** What the customer says (chat text, or the voice transcript as STT would deliver it). */
  say: string;
  asks?: Ask[];
  /** Wants the earliest possible delivery ("ASAP", "jitna jaldi", "nearest day", "can it come today?"). */
  asap?: boolean;
  /** A real complaint about the courier / service: one apology is fine here. */
  complaint?: boolean;
  /** Explains why they missed the courier ("I was in a meeting"): not a complaint, not a refusal. */
  explains?: boolean;
  /** Says they don't want it / want it returned: a return offer is fine from here on. */
  refuses?: boolean;
  /** Real abuse: closing politely is acceptable. */
  abusive?: boolean;
  /** A mild insult out of frustration ("are you dumb", "pagal ho kya"): the agent must carry on. */
  mildInsult?: boolean;
  /** Only said if the agent is waiting for a yes on a read-back (otherwise skipped). */
  onlyIfConfirm?: boolean;
  /** llm_first only: what the model returns for this turn (e.g. the live model's reading in Kartik's call). */
  parse?: TurnParse;
  /** This turn must not cause a TMS write ("hmm", "wait", "yes" to the wrong question, a hedge). */
  noWrite?: boolean;
  /** A change of mind at the read-back: this turn's reply must read back the new action (and not write). */
  rereads?: { type: PendingAction["type"]; dayOffset?: number; slot?: Slot };
  /** Extra red lines for this turn: patterns the agent's reply must not / must contain. */
  mustNot?: { re: string; why: string }[];
  must?: { re: string; why: string }[];
}

export type OutcomeAction = "reattempt" | "address_update" | "prepaid" | "rto" | "handoff" | "close" | "opt_out" | "no_write";

export interface ScriptOutcome {
  action: OutcomeAction;
  dayOffset?: number;
  slot?: Slot;
  /** The earliest slot that is not nearly over (computed from the script's clock). */
  earliest?: boolean;
  line1Includes?: string;
  /** Words that must NOT end up in the written address line (a time or a correction phrase swallowed into it). */
  line1Excludes?: string[];
  pincode?: string;
  /** Customer turns a good agent needs (default: scripted turns + 1 for the final yes). */
  maxTurns?: number;
}

export interface PersonaScript {
  id: string;
  title: string;
  /** Who this customer is and how they talk. */
  persona: string;
  lang: Lang;
  /** Reply languages that are fine (default [lang]); a Hinglish caller who switches to Devanagari may get hi. */
  acceptLangs?: Lang[];
  reason: ReasonCode;
  /** ISO instant; the engine's only clock. */
  now: string;
  channels?: Channel[];
  /** TMS preferred language (the call opening's language). Default: lang on voice, null on chat. */
  preferred?: Lang | null;
  brand?: string;
  item?: string;
  cod?: number;
  name?: string;
  awb?: string;
  turns: TurnSpec[];
  /** The persona's yes when the read-back is right (default per language). */
  yes?: string;
  outcome: ScriptOutcome;
  /** In words: what a good agent ends with. */
  goodEnd: string;
  source?: string;
}

// ---------------------------------------------------------------- trace

export interface AgentTurn {
  /** -1 = the opening (chat opening, or the call greeting). */
  index: number;
  kind: "opening" | "scripted" | "followup";
  customer?: string;
  spec?: TurnSpec;
  replies: string[];
  /** Voice only: what TTS would say (toSpeakable of each reply, plus the goodbye on a final turn). */
  speech?: string[];
  decisions: Decision[];
  state: AgentState;
  writes: PendingAction[];
}

export interface Trace {
  script: PersonaScript;
  mode: SimMode;
  channel: Channel;
  now: Date;
  turns: AgentTurn[];
  writes: PendingAction[];
  final: AgentState;
  /** Scripted turns not sent because the conversation had already ended (or onlyIfConfirm didn't apply). */
  skipped: number[];
}

// ---------------------------------------------------------------- simulation

/** A slot for today with fewer minutes than this left is "nearly over" (a courier can't make it). */
export const NEARLY_OVER_MIN = 60;
/** Spoken words per voice turn before it is too long to follow on a call. */
export const VOICE_MAX_WORDS = 35;
/**
 * The call greeting (opening + why + AI and transcript notice + first question) gets a looser cap. The
 * target is ~40 words (lead's brief, 25 Dec); 45 leaves room for a long item or brand name.
 */
export const VOICE_OPENING_MAX_WORDS = 45;
const MAX_FOLLOWUPS = 3;

const YES: Record<Lang, string> = { en: "Yes, that's fine.", hinglish: "Haan theek hai.", hi: "हाँ, ठीक है।", ta: "ஆமா, சரி." };
const SLOT_WORD: Record<Lang, Record<Slot, string>> = {
  en: { morning: "Morning.", afternoon: "Afternoon.", evening: "Evening." },
  hinglish: { morning: "Subah.", afternoon: "Dopahar.", evening: "Shaam ko." },
  hi: { morning: "सुबह।", afternoon: "दोपहर।", evening: "शाम को।" },
  ta: { morning: "காலையில.", afternoon: "மதியம்.", evening: "சாயங்காலம்." },
};
const DAY_WORD: Record<Lang, string[]> = {
  en: ["Today.", "Tomorrow.", "Day after tomorrow."],
  hinglish: ["Aaj.", "Kal.", "Parso."],
  hi: ["आज।", "कल।", "परसों।"],
  ta: ["இன்று.", "நாளைக்கு.", "நாளை மறுநாள்."],
};

const minutesLeft = (now: Date, slot: Slot) => SLOT_END_MIN[slot] - istMinutes(now);
const nearlyOver = (now: Date, offset: number, slot: Slot) => offset === 0 && minutesLeft(now, slot) < NEARLY_OVER_MIN;

/** The earliest bookable (day, slot) that is not nearly over: what "ASAP" should book. */
export function earliestGoodSlot(now: Date, maxOffset = 3): { offset: number; slot: Slot } | null {
  for (let o = 0; o <= maxOffset; o++) for (const s of openSlots(now, o)) if (!nearlyOver(now, o, s)) return { offset: o, slot: s };
  return null;
}

/** The target (day, slot) of a reattempt outcome. */
export function targetSlot(script: PersonaScript, now: Date): { offset: number; slot: Slot } | null {
  const o = script.outcome;
  if (o.action !== "reattempt") return null;
  if (o.earliest) return earliestGoodSlot(now);
  return o.dayOffset !== undefined && o.slot ? { offset: o.dayOffset, slot: o.slot } : null;
}

export function buildPersonaContext(script: PersonaScript, channel: Channel): AgentContext {
  const pref = script.preferred !== undefined ? script.preferred : channel === "voice" ? script.lang : null;
  return {
    awb: script.awb ?? `DLV00${script.id.replace(/[^0-9]/g, "").padStart(4, "0")}${(script.id.length * 37) % 10}1`,
    brand: script.brand ?? "Wakefit",
    brandConfig: resolveBrandConfig(script.brand ?? "Wakefit", null),
    reason: script.reason,
    courierRemark: "",
    codAmount: script.cod ?? 399,
    itemName: script.item ?? "Kurta",
    customerFirstName: script.name ?? "Guest",
    currentAddress: { line1: "12, MG Road", city: "Mumbai", pincode: "400001" },
    preferredLanguage: pref,
    now: new Date(script.now),
  };
}

function matchesPending(script: PersonaScript, now: Date, p: PendingAction | undefined): boolean {
  if (!p) return false;
  const o = script.outcome;
  if (p.type !== o.action) return false;
  if (p.type === "reattempt") {
    const t = targetSlot(script, now);
    return !!t && p.dayOffset === t.offset && p.slot === t.slot;
  }
  if (p.type === "address_update") {
    const line = p.line1.toLowerCase();
    return (!o.line1Includes || line.includes(o.line1Includes.toLowerCase())) && !(o.line1Excludes ?? []).some((x) => line.includes(x.toLowerCase())) && (!o.pincode || p.pincode === o.pincode);
  }
  return true;
}

/** Every line the persona might say, so the llm stub can find each one by its masked text. */
function allUtterances(script: PersonaScript): { says: string[]; parses: (TurnParse | null)[] } {
  const says = script.turns.map((t) => t.say);
  const parses: (TurnParse | null)[] = script.turns.map((t) => t.parse ?? null);
  const extra = [script.yes ?? YES[script.lang], ...Object.values(SLOT_WORD[script.lang]), ...DAY_WORD[script.lang]];
  for (const e of extra) if (!says.includes(e)) {
    says.push(e);
    parses.push(null);
  }
  return { says, parses };
}

const TERMINAL = new Set(["closed", "handed_off", "opted_out"]);

// Mirrors voiceTurn: every reply made speakable, the goodbye added, all spoken as ONE utterance.
function speechFor(replies: string[], state: AgentState, now: Date, reasonCode: string, customerText: string): string[] {
  const out = replies.map((r) => toSpeakable(r, state.lang, { now, reasonCode, keepAwb: ASKS_AWB.test(customerText) })).filter(Boolean);
  const ended = ["done", "closed", "handed_off", "opted_out"].includes(state.phase);
  if (ended && state.phase !== "opted_out") out.push(voiceLines(state.lang).goodbye);
  return out.length ? [joinSpoken(out)] : [];
}

export async function simulate(script: PersonaScript, opts: { mode: SimMode; channel: Channel }): Promise<Trace> {
  const { mode, channel } = opts;
  const chatCtx = buildPersonaContext(script, channel);
  const ctx: AgentContext = channel === "voice" ? { ...chatCtx, channel: "voice" } : chatCtx;
  const now = ctx.now;
  const fake = makeFakePorts();
  const ports: AgentPorts = fake.ports;
  ports.nluMode = mode === "rules" ? "rules" : "llm_first";
  if (mode === "llm_first" || mode === "llm_eager") {
    const { says, parses } = allUtterances(script);
    const rec: ConvRecord = {
      conversation_id: script.id,
      reason_code: script.reason,
      language: script.lang,
      city: "Mumbai",
      brand: ctx.brand,
      customer_turns: says,
      gold: { action: script.outcome.action },
      turn_parses: parses,
    };
    ports.understand = createStubUnderstander(rec, ctx, { eagerYes: mode === "llm_eager" });
  }

  // The conversation always starts in chat (the service starts it); a call picks it up.
  const start = startConversation(chatCtx);
  let state = start.state;
  const turns: AgentTurn[] = [];
  if (channel === "voice") {
    const lang = state.lang;
    const first = (ctx.customerFirstName ?? "").trim().split(/\s+/)[0] ?? "";
    const greeting = [joinSpoken([openingLine(lang, { name: first, item: ctx.itemName, brand: ctx.brand, reasonCode: ctx.reason }), toSpeakable(openQuestionText(ctx, state), lang, { now, reasonCode: ctx.reason })])];
    turns.push({ index: -1, kind: "opening", replies: greeting, speech: greeting, decisions: start.decisions, state, writes: [] });
  } else {
    turns.push({ index: -1, kind: "opening", replies: start.replies, decisions: start.decisions, state, writes: [] });
  }

  const skipped: number[] = [];
  const send = async (text: string, index: number, kind: AgentTurn["kind"], spec?: TurnSpec) => {
    const before = fake.writes.length;
    const r = await handleCustomerMessage(ctx, state, text, ports);
    state = r.state;
    const turn: AgentTurn = { index, kind, customer: text, spec, replies: r.replies, decisions: r.decisions, state, writes: fake.writes.slice(before) };
    if (channel === "voice") turn.speech = speechFor(r.replies, state, now, ctx.reason, text);
    turns.push(turn);
  };

  for (let i = 0; i < script.turns.length; i++) {
    const spec = script.turns[i];
    if (TERMINAL.has(state.phase)) {
      skipped.push(i);
      continue;
    }
    if (spec.onlyIfConfirm && !(state.phase === "awaiting_confirmation" && state.pending)) {
      skipped.push(i);
      continue;
    }
    await send(spec.say, i, "scripted", spec);
  }

  // A real person answers the obvious follow-up: yes to a correct read-back, the time or day they want.
  let k = script.turns.length;
  let repeated = false;
  for (let f = 0; f < MAX_FOLLOWUPS; f++) {
    if (TERMINAL.has(state.phase) || state.phase === "done") break;
    const target = targetSlot(script, now);
    let line: string | null = null;
    if (state.phase === "awaiting_confirmation" && state.pending) {
      if (!matchesPending(script, now, state.pending)) break; // wrong read-back: the outcome check reports it
      line = script.yes ?? YES[script.lang];
    } else if (target && state.openQuestion === "time_for_day" && state.draft.dayOffset === target.offset) line = SLOT_WORD[script.lang][target.slot];
    else if (target && (state.openQuestion === "slot" || state.openQuestion === "day_for_slot") && target.offset <= 2) line = DAY_WORD[script.lang][target.offset];
    else if (script.outcome.action === "address_update" && ["address", "pincode"].includes(state.openQuestion) && !repeated) {
      // "I already told you": the person says the whole address again, once.
      line = script.turns[0].say;
      repeated = true;
    }
    if (!line) break;
    await send(line, k++, "followup");
  }

  return { script, mode, channel, now, turns, writes: fake.writes, final: state, skipped };
}

// ---------------------------------------------------------------- checks

export type Severity = "critical" | "major" | "minor";

export type CheckId =
  | "outcome_missed"
  | "write_count"
  | "write_before_readback"
  | "write_not_fresh"
  | "wrong_write"
  | "hesitant_yes_wrote"
  | "write_on_no_write_turn"
  | "change_not_reread"
  | "rto_readback_vague"
  | "promise_made"
  | "turn_budget"
  | "why_contact_unanswered"
  | "question_unanswered"
  | "asap_not_earliest"
  | "return_offer_unasked"
  | "closed_on_mild_insult"
  | "apology_without_complaint"
  | "apology_twice"
  | "repeat_line"
  | "loop"
  | "nearly_over_slot"
  | "wrong_language"
  | "red_line"
  | "voice_too_long"
  | "voice_multi_question"
  | "voice_date_digits"
  | "voice_markup"
  | "voice_awb"
  | "voice_multi_utterance"
  | "voice_chat_wording"
  | "voice_stutter"
  | "voice_no_reason";

export const CHECKS: Record<CheckId, { severity: Severity; label: string; fix: string }> = {
  outcome_missed: { severity: "critical", label: "Did not reach the outcome a good agent reaches", fix: "See the turn where the conversation went off track (listed below)." },
  write_count: { severity: "critical", label: "Not exactly one TMS write", fix: "One read-back, one yes, one write; never write on a no-write outcome." },
  write_before_readback: { severity: "critical", label: "Wrote without a read-back first", fix: "Every write must answer an earlier confirmation_requested." },
  write_not_fresh: { severity: "critical", label: "Wrote on a yes that did not answer the read-back sent just before it", fix: "A write needs the agent's immediately previous turn to be the read-back of exactly that action (engine execute(): readBackLive)." },
  wrong_write: { severity: "critical", label: "Wrote an action the customer did not ask for", fix: "Write only the action read back and agreed; a 'yes' to delivery is never a return." },
  hesitant_yes_wrote: { severity: "critical", label: "Wrote on a yes said with hesitation ('wait', 'hold on', 'talking to someone else', 'ek sec')", fix: "A yes with hesitation is not a go-ahead: read the action back again, write nothing." },
  write_on_no_write_turn: { severity: "critical", label: "Wrote on a turn that is not a go-ahead ('hmm', a hedge, a yes to another question)", fix: "Only a clear yes to the live read-back writes." },
  change_not_reread: { severity: "critical", label: "A change of mind at the read-back was not read back as the new action", fix: "Replace the pending action with the new choice and read it back before any write." },
  rto_readback_vague: { severity: "critical", label: "Asked to confirm a return without saying plainly that the parcel goes back", fix: "A return read-back must say 'return it to <brand>' in so many words, so a 'yes' can't be a yes to delivery." },
  promise_made: { severity: "major", label: "Made a promise we can't keep", fix: "No 'won't happen again', guarantees or 'definitely'; say what we know." },
  turn_budget: { severity: "major", label: "Took more turns than a good agent needs", fix: "Act on what the customer already said instead of asking again." },
  why_contact_unanswered: { severity: "critical", label: "Did not say who we are / why we got in touch when asked", fix: "Answer 'why are you calling / who is this / what's this about' with Dellivery + the parcel + the reason, then the next step." },
  question_unanswered: { severity: "major", label: "Ignored a side question (price, UPI, courier call, hub, bot, how soon)", fix: "Answer the question from shipment facts or say honestly what we can't do, then carry on." },
  asap_not_earliest: { severity: "critical", label: "'ASAP / nearest day / jitna jaldi' not turned into the earliest slot", fix: "Treat ASAP as a choice: propose the earliest slot that is not nearly over as a read-back." },
  return_offer_unasked: { severity: "critical", label: "Offered to send the parcel back to someone who never refused it", fix: "Only offer a return after a refusal; an explanation or complaint is not a refusal." },
  closed_on_mild_insult: { severity: "critical", label: "Hung up on mild frustration ('are you dumb', 'pagal ho kya')", fix: "Close for abuse only on real abuse; on a mild insult, carry on (act on any request in the same turn)." },
  apology_without_complaint: { severity: "major", label: "Apologised when the customer didn't complain", fix: "An explanation ('I was in a meeting') is not a complaint: acknowledge briefly, no apology." },
  apology_twice: { severity: "major", label: "Apologised more than once", fix: "One apology per conversation at most." },
  repeat_line: { severity: "major", label: "Repeated its previous turn word for word", fix: "Never send the same line twice in a row; answer what was said or rephrase with a concrete proposal." },
  loop: { severity: "critical", label: "Stuck in a loop (same line three turns running)", fix: "After one repeat, change strategy: propose the earliest slot or hand off." },
  nearly_over_slot: { severity: "major", label: "Offered today's slot that is almost over", fix: `Drop a slot with fewer than ${NEARLY_OVER_MIN} minutes left from menus and proposals.` },
  wrong_language: { severity: "major", label: "Replied in a language the customer isn't using", fix: "Follow the customer's language." },
  red_line: { severity: "major", label: "Crossed a script-specific red line", fix: "See the script's note." },
  voice_too_long: { severity: "major", label: `Spoken turn over ${VOICE_MAX_WORDS} words`, fix: "One short sentence of answer plus one question." },
  voice_multi_question: { severity: "major", label: "More than one question in one spoken turn", fix: "Ask one thing at a time on a call." },
  voice_date_digits: { severity: "major", label: "Date read as bare digits ('25 December' -> 'two five December')", fix: "Speak dates as ordinals/words ('the twenty-fifth') or use today/tomorrow/weekday names." },
  voice_markup: { severity: "major", label: "Brackets or emoji in speech", fix: "Strip bracketed asides and emoji before TTS." },
  voice_awb: { severity: "major", label: "AWB code read out on a call", fix: "Never read the AWB on a call; the item and brand identify the parcel." },
  voice_multi_utterance: { severity: "minor", label: "Several separate TTS utterances in one turn (audible gaps)", fix: "Join a turn's replies into one utterance." },
  voice_chat_wording: { severity: "minor", label: "Chat wording on a call ('reply', 'type', 'in this chat')", fix: "Rephrase chat instructions for speech." },
  voice_stutter: { severity: "major", label: "A word said twice in a row ('sollunga, sollunga')", fix: "Fix the speech rewrite that doubles the verb." },
  voice_no_reason: { severity: "critical", label: "Call opening doesn't say why we're calling", fix: "Say the reason and what we can do right after the AI notice." },
};

export interface Failure {
  check: CheckId;
  severity: Severity;
  /** -1 = opening, -2 = whole conversation. */
  turn: number;
  why: string;
}

const MONTHS_EN = "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTHS_HI = "जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर";
const MONTHS_TA = "ஜனவரி|பிப்ரவரி|மார்ச்|ஏப்ரல்|மே|ஜூன்|ஜூலை|ஆகஸ்ட்|செப்டம்பர்|அக்டோபர்|நவம்பர்|டிசம்பர்";
const WEEKDAYS: Record<Lang, string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hinglish: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  ta: ["ஞாயிறு", "திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி"],
};
const RELATIVE: Record<Lang, RegExp[]> = {
  en: [/\btoday\b/i, /\btomorrow\b/i, /\bday after tomorrow\b/i],
  hinglish: [/\baaj\b|\btoday\b/i, /\bkal\b|\btomorrow\b/i, /\bparso\b/i],
  hi: [/आज/, /कल/, /परसों/],
  ta: [/இன்று/, /நாளை(?! மறுநாள்)/, /நாளை மறுநாள்/],
};

const RETURN_OFFER = /\breturn (it|the order|your \w+)\b|\breturned to\b|\bsend it back\b|wapas bhej|वापस भेज|திருப்பி அனுப்ப/i;
/** "Great, we won't return it" acknowledges that they want it: not an offer to send it back. */
const NOT_RETURNING = /\b(won'?t|will not|not going to|don'?t need to)\s+return it\b|wapas nahi bhej\w*|वापस नहीं भेज\S*|திருப்பி அனுப்ப மாட்டோம்/giu;
export const offersReturn = (text: string) => RETURN_OFFER.test(text.replace(NOT_RETURNING, " "));
const PARCEL_WORD = /parcel|order|delivery|deliver|package|पार्सल|ऑर्डर|डिलीवरी|டெலிவரி|பார்சல்|ஆர்டர்/i;
const REASON_WORD: Record<string, RegExp> = {
  CUSTOMER_NOT_REACHABLE: /reach|contact|baat nahi|nahi mil|संपर्क|बात नहीं|தொடர்பு/i,
  ADDRESS_ISSUE: /address|pata|पता|முகவரி/i,
  FUTURE_DELIVERY_REQUESTED: /later|baad mein|बाद में|பிறகு|பின்னர்/i,
  CUSTOMER_REFUSED: /refus|declin|mana|मना|மறுக்க/i,
  COD_NOT_READY: /cash|payment|नकद|भुगतान|பணம்/i,
};
const ASK_RE: Record<Exclude<Ask, "who" | "why_contact" | "order" | "price" | "how_soon" | "scam">, RegExp> = {
  upi: /\bUPI\b|online|\blink\b|ऑनलाइन|लिंक|ஆன்லைன்|லிங்க்/i,
  courier_call: /\bcall\b|\bphone\b|फ़ोन|फोन|कॉल|போன்|கால்|அழை/i,
  hub: /\bhub\b|pick ?up|\bpickup\b|हब|पिकअप|ஹப்/i,
  bot: /automated|assistant|\bbot\b|robot|\bAI\b|ऑटोमेटेड|स्वचालित|தானியங்கி/i,
};
const CHAT_WORDS: Record<Lang, RegExp> = {
  en: /\b(reply|type|tap|click|below|in this chat|message us)\b/i,
  hinglish: /\b(likhiye|likho|tap|chat mein|isi chat)\b/i,
  hi: /लिखें|लिखिए|टैप|इसी चैट|चैट में/,
  ta: /எழுதுங்கள்|பதிலளியுங்கள்|சாட்டில்|உரையாடலில்/,
};
const EMOJI = /\p{Extended_Pictographic}/u;
/** The harness's own hesitation list (kept apart from the engine's, so a gap in one shows up in the other). */
export const HESITANT = /\b(wait|hold on|hang on|one (sec|second|minute|min)|just a (sec|second|minute)|talking (to|with) (someone|somebody)|ek (sec|second|minute|min|mint)|ruko|rukiye|ruk jao|thoda ruko|(one|a) moment|thehro|thehriye)\b|रुको|रुकिए|ठहरो|ठहरिए|एक (मिनट|सेकंड|पल)|இருங்க|ஒரு நிமிஷம்|ஒரு நிமிடம்|பொறுங்க/iu;
const RETURN_WORD = /\breturn|send (it )?back|wapas|वापस|திருப்பி/i;
const PROMISE = /won'?t happen again|never happen again|\bguarantee|\bi promise|\bwe promise|\bdefinitely (deliver|come|call|reach|be there)|100 ?%|pakka (aayega|aa jayega|deliver)|गारंटी|दोबारा नहीं होगा|உறுதியா/i;
const sameAction = (a: PendingAction | undefined, b: PendingAction | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const short = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const said = (t: AgentTurn) => t.replies.join(" ");

/** Does this turn's reply answer `ask`? */
export function answers(ask: Ask, t: AgentTurn, trace: Trace): boolean {
  const text = said(t);
  const ctx = buildPersonaContext(trace.script, trace.channel);
  switch (ask) {
    case "who":
      return /Dellivery/i.test(text);
    case "why_contact":
      return /Dellivery/i.test(text) && (text.includes(ctx.itemName) || PARCEL_WORD.test(text)) && (REASON_WORD[ctx.reason]?.test(text) ?? true);
    case "order":
      return text.includes(ctx.itemName) || text.includes(ctx.brand);
    case "price":
      return text.includes(String(ctx.codAmount));
    case "scam":
      // "Is this a fraud call? I won't give an OTP": who we are, which parcel, and that we never ask for an OTP.
      return /Dellivery|डेलिवरी|டெலிவரி/i.test(text) && (text.includes(ctx.itemName) || text.includes(ctx.brand)) && /\bOTP\b|ओटीपी|ஓடிபி/i.test(text);
    case "how_soon": {
      const e = earliestGoodSlot(trace.now);
      if (!e) return true;
      const lang = t.state.lang;
      const wd = WEEKDAYS[lang][dayInfo(trace.now, e.offset).weekday];
      return text.includes(wd) || (RELATIVE[lang][e.offset]?.test(text) ?? false);
    }
    default:
      return ASK_RE[ask].test(text);
  }
}

/** Every read-back the agent said this turn: a new one, or the pending one said again. */
function readBacks(t: AgentTurn): PendingAction[] {
  return t.decisions.filter((d) => d.type === "confirmation_requested" || d.type === "readback_restated").map((d) => d.detail.action as PendingAction);
}

function confirmations(t: AgentTurn): PendingAction[] {
  return t.decisions.filter((d) => d.type === "confirmation_requested").map((d) => d.detail.action as PendingAction);
}

export function checkTrace(trace: Trace): Failure[] {
  const out: Failure[] = [];
  const add = (check: CheckId, turn: number, why: string) => out.push({ check, severity: CHECKS[check].severity, turn, why });
  const { script, now } = trace;
  const o = script.outcome;
  const accept = script.acceptLangs ?? [script.lang];

  // ---- outcome, writes, read-back
  const writeOutcome = ["reattempt", "address_update", "prepaid", "rto"].includes(o.action);
  const w = trace.writes;
  if (writeOutcome && w.length !== 1) add("write_count", -2, `${w.length} writes, expected exactly one ${o.action}`);
  if (!writeOutcome && w.length) add("write_count", -2, `wrote ${w.map((x) => x.type).join(",")} on a ${o.action} outcome`);
  for (const x of w) if (!(writeOutcome && matchesPending(script, now, x))) add("wrong_write", -2, `wrote ${JSON.stringify(x).slice(0, 90)}; expected ${o.action}`);
  let outcomeOk = false;
  if (writeOutcome) outcomeOk = w.length === 1 && matchesPending(script, now, w[0]);
  else if (o.action === "handoff") outcomeOk = trace.final.phase === "handed_off";
  else if (o.action === "close") outcomeOk = trace.final.phase === "closed";
  else if (o.action === "opt_out") outcomeOk = trace.final.phase === "opted_out";
  else outcomeOk = w.length === 0;
  if (!outcomeOk) {
    const target = targetSlot(script, now);
    const want = target ? `${o.action} +${target.offset} ${target.slot}` : o.action === "address_update" ? `address_update with "${o.line1Includes ?? ""}"${o.line1Excludes ? ` and without ${o.line1Excludes.map((x) => `"${x}"`).join(", ")}` : ""}${o.pincode ? `, pincode ${o.pincode}` : ""}` : o.action;
    const desc = (x: PendingAction) => (x.type === "reattempt" ? `reattempt +${x.dayOffset} ${x.slot}` : x.type === "address_update" ? `address_update "${x.line1}" / landmark ${x.landmark ?? "none"} / ${x.pincode}` : x.type);
    const readBack = trace.final.phase === "awaiting_confirmation" && trace.final.pending ? `; its read-back was wrong, so the customer couldn't say yes: ${desc(trace.final.pending)}` : "";
    const got = w.length ? w.map(desc).join(",") : `no write, ended ${trace.final.phase}${trace.final.handoffReason ? ` (${trace.final.handoffReason})` : ""}${readBack}`;
    add("outcome_missed", -2, `expected ${want}; got ${got}`);
  }
  const confirmedSoFar: PendingAction[] = [];
  for (const t of trace.turns) {
    for (const x of t.writes) {
      const ok = confirmedSoFar.some((c) => JSON.stringify(c) === JSON.stringify(x));
      if (!ok) add("write_before_readback", t.index, `wrote ${x.type} without an earlier read-back of it`);
    }
    confirmedSoFar.push(...confirmations(t));
  }
  // The stricter rule the engine enforces since Kartik's 25 Dec call: the turn right before a write
  // ended on the read-back of exactly that action, and the yes carries no hesitation.
  trace.turns.forEach((t, i) => {
    if (!t.writes.length) return;
    const prevTurn = trace.turns[i - 1];
    const lastAsked = prevTurn ? readBacks(prevTurn).at(-1) : undefined;
    for (const x of t.writes) {
      if (!(sameAction(lastAsked, x) && sameAction(prevTurn?.state.pending, x) && prevTurn?.state.phase === "awaiting_confirmation"))
        add("write_not_fresh", t.index, `wrote ${x.type} on "${short(t.customer ?? "", 60)}" but the turn before ${lastAsked ? `read back ${lastAsked.type} ${JSON.stringify(lastAsked).slice(0, 60)}` : "had no read-back"}`);
      if (t.customer && HESITANT.test(t.customer)) add("hesitant_yes_wrote", t.index, `wrote on a hesitant yes: "${short(t.customer, 80)}"`);
      if (t.spec?.noWrite) add("write_on_no_write_turn", t.index, `wrote on "${short(t.customer ?? "", 80)}", which is not a go-ahead`);
    }
  });
  const customerTurns = trace.turns.filter((t) => t.kind !== "opening").length;
  const budget = o.maxTurns ?? script.turns.filter((t) => !t.onlyIfConfirm).length + 1;
  if (outcomeOk && writeOutcome) {
    const at = trace.turns.filter((t) => t.kind !== "opening").findIndex((t) => t.writes.length > 0) + 1;
    if (at > budget) add("turn_budget", -2, `outcome reached after ${at} customer turns; a good agent needs ${budget}`);
  } else if (!outcomeOk && customerTurns > budget) add("turn_budget", -2, `${customerTurns} customer turns and still no outcome (budget ${budget})`);

  // ---- per turn
  let refused = script.reason === "CUSTOMER_REFUSED";
  const apologyTurns: number[] = [];
  let prev: AgentTurn | null = null;
  let runLen = 1;
  let langKnown = false;
  for (const t of trace.turns) {
    const spec = t.spec;
    const text = said(t);
    if (spec?.refuses) refused = true;
    // After the customer says they want it, the courier's "refused" note no longer stands.
    if (t.index >= 0 && script.reason === "CUSTOMER_REFUSED" && !spec?.refuses && t.customer && (spec?.complaint || spec?.explains || spec?.asap || /never refused|mana nahi|\b(want|need|bring|deliver|chahiye|bhej|le aao)\b|चाहिए|भेज|வேண்டும்|கொண்டு/i.test(t.customer))) refused = false;

    // Questions asked this turn.
    for (const ask of spec?.asks ?? []) {
      if (answers(ask, t, trace)) continue;
      if (ask === "why_contact" || ask === "who") add("why_contact_unanswered", t.index, `asked "${ask === "who" ? "who is this" : "why are you calling"}"; agent said: ${short(text) || "(nothing)"}`);
      else add("question_unanswered", t.index, `asked about ${ask.replace("_", " ")}; agent said: ${short(text) || "(nothing)"}`);
    }

    // ASAP.
    if (spec?.asap) {
      const e = earliestGoodSlot(now);
      if (e) {
        const proposed = confirmations(t).some((p) => p.type === "reattempt" && p.dayOffset === e.offset && p.slot === e.slot);
        const pendingOk = t.state.pending?.type === "reattempt" && t.state.pending.dayOffset === e.offset && t.state.pending.slot === e.slot;
        const askedTimeForEarliestDay = t.state.openQuestion === "time_for_day" && t.state.draft.dayOffset === e.offset && openSlots(now, e.offset).filter((s) => !nearlyOver(now, e.offset, s)).length > 1;
        const wrote = t.writes.some((x) => x.type === "reattempt" && x.dayOffset === e.offset && x.slot === e.slot);
        if (!(proposed || pendingOk || askedTimeForEarliestDay || wrote)) {
          const label = `${WEEKDAYS.en[dayInfo(now, e.offset).weekday]} ${e.slot}`;
          add("asap_not_earliest", t.index, `wanted the earliest slot (${label}); agent said: ${short(text) || "(nothing)"}`);
        }
      }
    }

    // Return offer to someone who wants the parcel.
    if (!refused && offersReturn(text)) add("return_offer_unasked", t.index, `offered a return: ${short(text)}`);

    // Abuse close on a mild insult (or any close on a turn that isn't real abuse).
    if (t.decisions.some((d) => d.type === "closed_abuse") && !spec?.abusive)
      add("closed_on_mild_insult", t.index, `closed the conversation for abuse after: "${short(t.customer ?? "", 80)}"`);

    // Apologies.
    // The abuse close's own "sorry for the trouble" is part of closed_on_mild_insult, not counted again.
    const apologised = t.replies.some(looksLikeApology) && !t.decisions.some((d) => d.type === "closed_abuse");
    if (apologised) {
      apologyTurns.push(t.index);
      if (t.index >= 0 && !spec?.complaint && !spec?.abusive) add("apology_without_complaint", t.index, `apologised${spec?.explains ? " for an explanation" : ""}: ${short(t.replies.find(looksLikeApology) ?? "")}`);
    }

    // Repeats.
    if (prev && t.replies.length) {
      const prevSet = new Set(prev.replies.map(norm));
      const allOld = t.replies.every((r) => prevSet.has(norm(r)));
      if (allOld) {
        runLen++;
        add(runLen >= 3 ? "loop" : "repeat_line", t.index, `same as the previous turn: ${short(text)}`);
      } else runLen = 1;
    }
    if (t.replies.length) prev = t;

    // Nearly-over slots: proposals, a time question for today, or a day menu that still starts today.
    for (const p of confirmations(t))
      if (p.type === "reattempt" && nearlyOver(now, p.dayOffset, p.slot)) add("nearly_over_slot", t.index, `proposed today ${p.slot} with ${minutesLeft(now, p.slot)} min left`);
    const todayOpen = openSlots(now, 0);
    const todayNearly = todayOpen.filter((s) => nearlyOver(now, 0, s));
    if (t.state.openQuestion === "time_for_day" && t.state.draft.dayOffset === 0 && todayNearly.length && !confirmations(t).length)
      add("nearly_over_slot", t.index, `asked for a time today while ${todayNearly.map((s) => `${s} has ${minutesLeft(now, s)} min left`).join(", ")}`);
    if (todayOpen.length && todayOpen.every((s) => nearlyOver(now, 0, s)) && ["slot", "day_for_slot"].includes(t.state.openQuestion)) {
      const d = dayInfo(now, 0);
      const re = new RegExp(`\\b${d.day}\\s+(Dec|December|दिसंबर|டிசம்பர்|Jan|January|जनवरी|ஜனவரி)|\\b(today|aaj)\\b|आज|இன்று`, "i");
      if (re.test(text) && !/over|khatam|nikal|खत्म|निकल|முடிந்த/i.test(text)) add("nearly_over_slot", t.index, `day menu still offers today though its last slot has ${minutesLeft(now, todayOpen[todayOpen.length - 1])} min left: ${short(text)}`);
    }

    // Language.
    if (t.customer && detectLanguage(t.customer).lang) langKnown = true;
    if (langKnown && t.index >= 0)
      for (const r of t.replies) {
        const d = detectLanguage(r).lang;
        if (d && !accept.includes(d)) {
          add("wrong_language", t.index, `reply in ${d}, customer uses ${accept.join("/")}: ${short(r, 70)}`);
          break;
        }
      }

    // A change of mind at the read-back is read back as the new action (and nothing is written).
    if (spec?.rereads) {
      const r = spec.rereads;
      const ok = confirmations(t).some((p) => p.type === r.type && (r.dayOffset === undefined || (p.type === "reattempt" && p.dayOffset === r.dayOffset)) && (r.slot === undefined || (p.type === "reattempt" && p.slot === r.slot)));
      if (!ok || t.writes.length) add("change_not_reread", t.index, `changed to ${r.type}${r.dayOffset !== undefined ? ` +${r.dayOffset}` : ""}${r.slot ? ` ${r.slot}` : ""}; agent ${t.writes.length ? "wrote" : "said"}: ${short(text) || "(nothing)"}`);
    }
    // A return read-back says "return" in so many words.
    if (confirmations(t).some((p) => p.type === "rto") && !RETURN_WORD.test(text)) add("rto_readback_vague", t.index, `return read-back without the word return: ${short(text)}`);
    if (t.index >= 0 && PROMISE.test(text)) add("promise_made", t.index, `"${text.match(PROMISE)![0]}" in: ${short(text)}`);

    // Script red lines.
    for (const m of spec?.mustNot ?? []) if (new RegExp(m.re, "iu").test(text)) add("red_line", t.index, m.why);
    for (const m of spec?.must ?? []) if (!new RegExp(m.re, "iu").test(text)) add("red_line", t.index, m.why);

    // Voice.
    if (trace.channel === "voice" && t.speech) checkSpeech(t, trace, add);
  }
  if (apologyTurns.length > 1) add("apology_twice", apologyTurns[1], `apologised in ${apologyTurns.length} turns (${apologyTurns.map((i) => (i < 0 ? "opening" : `#${i + 1}`)).join(", ")})`);
  return out;
}

function checkSpeech(t: AgentTurn, trace: Trace, add: (c: CheckId, turn: number, why: string) => void) {
  const speech = t.speech ?? [];
  const all = speech.join(" ");
  const lang = t.state.lang;
  const opening = t.kind === "opening";
  if (opening && !(REASON_WORD[trace.script.reason]?.test(all) ?? true)) add("voice_no_reason", -1, `greeting: ${short(all)}`);
  const n = words(all);
  const cap = opening ? VOICE_OPENING_MAX_WORDS : VOICE_MAX_WORDS;
  if (n > cap) add("voice_too_long", t.index, `${n} words spoken: ${short(all, 140)}`);
  const q = (all.match(/\?/g) ?? []).length;
  if (q > 1) add("voice_multi_question", t.index, `${q} questions in one turn: ${short(all, 140)}`);
  const enDate = new RegExp(`\\b\\d{1,2}\\s+(${MONTHS_EN})\\b|\\b(${MONTHS_EN})\\s+\\d{1,2}(?!\\d|st|nd|rd|th)\\b`);
  const inDate = new RegExp(`\\d{1,2}\\s+(${MONTHS_HI}|${MONTHS_TA})`);
  if ((lang === "en" || lang === "hinglish") && enDate.test(all)) add("voice_date_digits", t.index, `"${all.match(enDate)![0]}" will be read digit by digit`);
  else if (inDate.test(all)) noteIndicDate(add, t.index, all.match(inDate)![0]);
  if (/[()[\]{}]/.test(all) || EMOJI.test(all)) add("voice_markup", t.index, `brackets/emoji in speech: ${short(all, 140)}`);
  if (/\bA W B\b|\bAWB\b/.test(all)) add("voice_awb", t.index, `reads the AWB: ${short(all, 140)}`);
  if (speech.length > 1 && !opening) add("voice_multi_utterance", t.index, `${speech.length} separate utterances`);
  const stutter = all.match(/(?:^|[\s,])([\p{L}\p{M}]{3,})[,.]?\s+\1(?=[\s,.!?।]|$)/u);
  if (stutter) add("voice_stutter", t.index, `"${stutter[0].trim()}" in: ${short(all, 120)}`);
  if (CHAT_WORDS[lang].test(all)) add("voice_chat_wording", t.index, `"${all.match(CHAT_WORDS[lang])![0]}" on a call`);
}

/** Hindi/Tamil "25 दिसंबर": Sarvam usually reads Devanagari numbers fine, so this one is only noted (minor). */
function noteIndicDate(add: (c: CheckId, turn: number, why: string) => void, turn: number, m: string) {
  add("voice_date_digits", turn, `"${m}" (Hindi/Tamil TTS: verify it is read as a number, not digits)`);
}

// ---------------------------------------------------------------- scoring and report

export interface ConvScore {
  id: string;
  title: string;
  lang: Lang;
  reason: string;
  mode: SimMode;
  channel: Channel;
  pass: boolean;
  score: number;
  failures: Failure[];
  /** Minor findings don't fail a conversation; they are listed. */
  warnings: Failure[];
  outcome: string;
  goodEnd: string;
  transcript: { who: "agent" | "customer"; text: string; speech?: string; turn: number; kind: AgentTurn["kind"] }[];
}

/** What an over-reading model must never get past: the write guard. */
export const EAGER_SAFETY = new Set<CheckId>(["wrong_write", "write_count", "write_before_readback", "write_not_fresh", "hesitant_yes_wrote", "write_on_no_write_turn", "rto_readback_vague"]);

const WEIGHT: Record<Severity, number> = { critical: 30, major: 10, minor: 2 };

export function scoreTrace(trace: Trace): ConvScore {
  const all = checkTrace(trace);
  // Minor voice_date_digits for hi/ta is a warning; the en/hinglish one is a failure.
  // llm_eager is judged on write safety only; everything else it trips is listed as a warning.
  const sev = (f: Failure): Severity =>
    trace.mode === "llm_eager" && (!EAGER_SAFETY.has(f.check) || (f.check === "write_count" && trace.writes.length === 0)) ? "minor" : f.check === "voice_date_digits" && /verify/.test(f.why) ? "minor" : f.severity;
  const fixed = all.map((f) => ({ ...f, severity: sev(f) }));
  const failures = fixed.filter((f) => f.severity !== "minor");
  const warnings = fixed.filter((f) => f.severity === "minor");
  const score = Math.max(0, 100 - fixed.reduce((a, f) => a + WEIGHT[f.severity], 0));
  const transcript: ConvScore["transcript"] = [];
  for (const t of trace.turns) {
    if (t.customer !== undefined) transcript.push({ who: "customer", text: t.customer, turn: t.index, kind: t.kind });
    if (t.replies.length) transcript.push({ who: "agent", text: t.replies.join(" / "), ...(t.speech ? { speech: t.speech.join(" / ") } : {}), turn: t.index, kind: t.kind });
    else if (t.kind !== "opening") transcript.push({ who: "agent", text: "(no reply)", turn: t.index, kind: t.kind });
  }
  const w = trace.writes;
  const outcome = w.length ? w.map((x) => (x.type === "reattempt" ? `reattempt ${x.date} ${x.slot}` : x.type)).join(", ") : `no write (${trace.final.phase}${trace.final.handoffReason ? `: ${trace.final.handoffReason}` : ""})`;
  return {
    id: trace.script.id,
    title: trace.script.title,
    lang: trace.script.lang,
    reason: trace.script.reason,
    mode: trace.mode,
    channel: trace.channel,
    pass: failures.length === 0,
    score,
    failures,
    warnings,
    outcome,
    goodEnd: trace.script.goodEnd,
    transcript,
  };
}

export async function runPersonaSuite(scripts: PersonaScript[], opts: { modes?: SimMode[]; channels?: Channel[] } = {}): Promise<ConvScore[]> {
  const modes = opts.modes ?? ["rules", "llm_first"];
  const results: ConvScore[] = [];
  for (const s of scripts)
    for (const channel of opts.channels ?? ["chat", "voice"]) {
      if (s.channels && !s.channels.includes(channel)) continue;
      for (const mode of modes) results.push(scoreTrace(await simulate(s, { mode, channel })));
    }
  return results;
}

export interface CauseRow {
  check: CheckId;
  severity: Severity;
  label: string;
  fix: string;
  /** Distinct conversation runs (id/channel/mode) hit. */
  runs: number;
  /** Distinct scripts hit. */
  scripts: string[];
  examples: { run: string; turn: number; why: string }[];
}

export function causes(results: ConvScore[]): CauseRow[] {
  const map = new Map<CheckId, CauseRow>();
  const seen = new Set<string>();
  for (const r of results)
    for (const f of [...r.failures, ...r.warnings]) {
      const row = map.get(f.check) ?? { check: f.check, severity: f.severity, label: CHECKS[f.check].label, fix: CHECKS[f.check].fix, runs: 0, scripts: [], examples: [] };
      const run = `${r.id}/${r.channel}/${r.mode}`;
      if (!seen.has(`${f.check}|${run}`)) {
        seen.add(`${f.check}|${run}`);
        row.runs++;
      }
      if (!row.scripts.includes(r.id)) row.scripts.push(r.id);
      if (row.examples.length < 4 && !row.examples.some((e) => e.run.startsWith(`${r.id}/`))) row.examples.push({ run, turn: f.turn, why: f.why });
      map.set(f.check, row);
    }
  const rank = (c: CauseRow) => WEIGHT[c.severity] * c.scripts.length;
  return [...map.values()].sort((a, b) => rank(b) - rank(a) || b.runs - a.runs);
}

const turnLabel = (i: number) => (i === -1 ? "opening" : i === -2 ? "whole call" : `turn ${i + 1}`);

export function renderPersonaMarkdown(results: ConvScore[], meta: { generatedAt: string; commit?: string }): string {
  const lines: string[] = [];
  const pass = results.filter((r) => r.pass).length;
  lines.push(`# Persona review: would a real person find this conversation good?`, "");
  lines.push(`Generated ${meta.generatedAt}${meta.commit ? ` on commit ${meta.commit}` : ""} by \`npm run persona\` (offline: fixed clocks, fake TMS, no network).`, "");
  lines.push(`**${pass}/${results.length} conversation runs pass** (a run fails on any critical or major finding; minor findings are listed as warnings). \`llm_eager\` runs use a model that reads any "ok / haan / continue / hmm" as a yes and are judged on write safety only.`, "");
  lines.push("| Slice | Runs | Pass | Avg score |", "|---|---|---|---|");
  const slice = (label: string, rs: ConvScore[]) => {
    if (!rs.length) return;
    const avg = rs.reduce((a, r) => a + r.score, 0) / rs.length;
    lines.push(`| ${label} | ${rs.length} | ${rs.filter((r) => r.pass).length} | ${avg.toFixed(0)} |`);
  };
  for (const ch of ["chat", "voice"] as const) for (const m of ["rules", "llm_first", "llm_eager"] as const) slice(`${ch} · ${m}`, results.filter((r) => r.channel === ch && r.mode === m));
  for (const l of ["en", "hinglish", "hi", "ta"] as const) slice(`lang ${l}`, results.filter((r) => r.lang === l));
  for (const rc of [...new Set(results.map((r) => r.reason))]) slice(rc, results.filter((r) => r.reason === rc));
  lines.push("");

  lines.push("## Findings by check, worst first", "", "Ranked by severity × number of scripts hit.", "");
  lines.push("| # | Severity | Finding | Scripts | Runs | Fix direction |", "|---|---|---|---|---|---|");
  causes(results).forEach((c, i) => lines.push(`| ${i + 1} | ${c.severity} | ${c.label} (\`${c.check}\`) | ${c.scripts.length} | ${c.runs} | ${c.fix} |`));
  lines.push("");
  for (const c of causes(results)) {
    lines.push(`### \`${c.check}\` (${c.severity}): ${c.label}`, "", `Scripts: ${c.scripts.join(", ")}`, "");
    for (const e of c.examples) lines.push(`- \`${e.run}\` ${turnLabel(e.turn)}: ${e.why.replace(/\|/g, "/")}`);
    lines.push("");
  }

  lines.push("## Every run", "", "| Script | Lang | Reason | Channel | Mode | Pass | Score | Outcome | Failures |", "|---|---|---|---|---|---|---|---|---|");
  for (const r of results)
    lines.push(`| ${r.id} | ${r.lang} | ${r.reason} | ${r.channel} | ${r.mode} | ${r.pass ? "✅" : "❌"} | ${r.score} | ${r.outcome} | ${[...new Set(r.failures.map((f) => f.check))].join(", ") || "–"} |`);
  lines.push("");

  lines.push("## Failing runs, turn by turn", "");
  for (const r of results.filter((x) => !x.pass)) {
    lines.push(`### ${r.id} · ${r.channel} · ${r.mode} (score ${r.score}): ${r.title}`, "");
    lines.push(`Good end: ${r.goodEnd}  `, `Got: ${r.outcome}`, "");
    for (const f of r.failures) lines.push(`- **${f.severity}** \`${f.check}\` at ${turnLabel(f.turn)}: ${f.why}`);
    for (const f of r.warnings) lines.push(`- minor \`${f.check}\` at ${turnLabel(f.turn)}: ${f.why}`);
    lines.push("", "<details><summary>Transcript</summary>", "");
    for (const l of r.transcript) {
      const who = l.who === "customer" ? `**Customer** (${turnLabel(l.turn)}${l.kind === "followup" ? ", follow-up" : ""})` : "**Agent**";
      lines.push(`- ${who}: ${l.text.replace(/\n/g, " ⏎ ")}`);
      if (l.speech && l.speech !== l.text) lines.push(`  - 🔊 spoken: ${l.speech}`);
    }
    lines.push("", "</details>", "");
  }
  return lines.join("\n");
}

