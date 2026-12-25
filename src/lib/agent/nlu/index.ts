// Rule-based understanding of one customer message. Produces flags and entities; the engine
// decides what to do with them (with an explicit priority order) based on the dialogue state.

import type { Lang } from "@/lib/brands/config";
import type { Slot } from "@/lib/tms/types";
import type { Goal, Intent, OpenQuestion } from "../types";
import { extractPincode, looksLikeAddress, parseAddress, parseCorrection, saysNoLandmark, type AddressCorrection, type ParsedAddress } from "./address";
import {
  abuseLevel,
  acceptsDelivery,
  isAbuse,
  isAsap,
  saysAnyDay,
  isExcuse,
  isAskBot,
  isAskHuman,
  isChangeRequest,
  isComplaint,
  isDiscountAsk,
  isGreeting,
  isHedge,
  isOffTopic,
  isOptOut,
  isOrderQuestion,
  isHubPickup,
  isWhyContact,
  isCourierCallQuestion,
  isScamWorry,
  wantsCallLater,
  wantsRepeat,
  asksExactTime,
  justDeliver,
  isStatusQuestion,
  isThanks,
  looksLikeQuestion,
  mentionsDelivery,
  refusal,
  wantsPrepaid,
  yesNo,
  type AbuseLevel,
  type Refusal,
} from "./intents";
import { detectLanguage } from "./lang";
import { extractSlot, type DayRef } from "./slots";
import { latinTokens, normalizeDigits } from "./text";

export { detectLanguage } from "./lang";
export { extractSlot, type DayRef } from "./slots";
export { parseAddress, extractPincode, looksLikeAddress, isCompleteLine1, isAddressish, hasHouseNumber, hasStreet, applyCorrection, parseCorrection, type AddressCorrection } from "./address";

export interface NluContext {
  openQuestion: OpenQuestion;
  goal: Goal | null;
  brand?: string;
}

export interface Understanding {
  lang: Lang | null;
  optOut: boolean;
  abuse: boolean;
  askHuman: boolean;
  askBot: boolean;
  discountAsk: boolean;
  offTopic: boolean;
  statusQuestion: boolean;
  greeting: boolean;
  thanks: boolean;
  yes: boolean;
  no: boolean;
  change: boolean;
  prepaid: boolean;
  refusal: Refusal;
  accept: boolean;
  day: DayRef | null;
  slot: Slot | null;
  anySlot: boolean;
  /** Address pieces, only when the message reads as an address or we asked for one. */
  address: ParsedAddress | null;
  /** "I'll think about it": not a yes, not a no. No write may happen in this turn. */
  hedge: boolean;
  /** "Which product was it? How much?": answered from the shipment's own data. */
  orderQuestion: boolean;
  /** "Can I pick it up from your hub?": answered honestly (not offered), then the open question again. */
  hubPickup?: boolean;
  /** "Why are you calling? What's this about?": answered with who we are and why we got in touch. */
  whyContact?: boolean;
  /** "Will the courier call me before coming?": answered honestly (no promise), then carry on. */
  courierCall?: boolean;
  /** "Is this a scam? I won't give an OTP": answered with who we are, the parcel, and that we ask for no OTP. */
  scamWorry?: boolean;
  /** "Can you repeat?", "kya bola? phir se bolo": the open question (or read-back) again, no "sorry". */
  repeat?: boolean;
  /** "Kitne baje aayega exactly?": no exact time can be promised; the courier comes within the slot. */
  exactTime?: boolean;
  /** "Raat 10 baje", "after 9 pm": a time after the last slot; answered with the latest slot. */
  lateHours?: boolean;
  /** "I'm driving, call me later": a callback request (to the desk unless a day came with it). */
  callLater?: boolean;
  /** Blames the courier or the service ("delivery wale ka phone hi nahi aya"): apologise first. */
  complaint: boolean;
  /** Explains why they missed the courier ("I was in a meeting, couldn't pick up"): not a complaint, not a no. */
  excuse?: boolean;
  /** "As soon as possible", "kitni jaldi aa sakte ho?": the earliest bookable slot, read back. */
  asap?: boolean;
  /** How bad the abuse is, by the rules (null when the rules see none; the model may still flag abuse). */
  abuseLevel?: AbuseLevel | null;
  /** In the address flow, a fix to one piece already given ("Flat 17 not 7"); the engine applies it to the draft. */
  correction?: AddressCorrection | null;
  /** Wants to change the delivery address, whether or not the pieces came with it ("address change karna hai"). */
  addressChange: boolean;
  intents: Intent[];
  /** 0..1; below 0.5 the engine may ask the LLM. */
  confidence: number;
}

const ADDRESS_QUESTIONS: OpenQuestion[] = ["address", "pincode", "pincode_or_return"];

const ADDRESS_NOUN = /\b(address|addr|adress|pata|location)\b|पता|முகவரி/iu;
const ADDRESS_CHANGE_CUE =
  /\b(change|chnage|badal\w*|update|new|naya|nayi|alag|galat|wrong|incorrect|correct|edit|shift\w*|moved?|different)\b|बदल|गलत|नया|मாற்ற|தவறு|புதிய/iu;
const SAME_ADDRESS = /\b(same|wahi|vahi|usi)\b|वही|அதே/iu;

/** "Address change karna hai", "wrong address", "pata badalna hai": the address path, details to follow. */
// "I moved to Pune", "ghar shift ho gaya", "हमने घर बदल लिया": a new address, with or without the word "address".
const MOVED = /\b(moved|shifted|relocated)\s+(to|from|house|home|out|last|recently)\b|\b(ghar|flat|room|makaan)\s+(shift|change|badal)\w*|\bshift\s+ho\s+gay\w*|घर\s*(बदल|शिफ्ट)|வீடு\s*(மாற்றி|மாறிட்|மாத்திட்)/iu;

export function wantsAddressChange(text: string): boolean {
  return (ADDRESS_NOUN.test(text) && ADDRESS_CHANGE_CUE.test(text) && !SAME_ADDRESS.test(text)) || MOVED.test(text);
}

// "Yeah, tell me", "haan bolo", "बोलिए", "சொல்லுங்க" at the end of a short pickup ("Haan wo... ek sec... haan
// bolo"), or a cut-off "who...": the customer is listening and wants to know what this is about.
const GO_AHEAD = /^(?:(?:yeah|yes|haan|han|ha|ji|ok|okay|hello|hi|हाँ|हां|जी|ஆமா|சரி)\s+)?(?:tell me|go ahead|bolo|boliye|bataiye|batao|बोलिए|बोलो|बताइए|बताओ|சொல்லுங்க|சொல்லுங்கள்|sollunga)$/iu;
/** The last clause of a message ("Haan wo... ek sec... haan bolo" -> "haan bolo"). */
const lastClause = (t: string) => (t.split(/[.,!?…।\n]+/u).map((x) => x.trim()).filter(Boolean).pop() ?? "").toLowerCase();
const WHO_CUT = /\bwho\s*(?:\.{2,}|…|\?)|कौन\s*(?:\.{2,}|…|\?)|யாரு?\s*(?:\.{2,}|…|\?)/iu;

export function understand(text: string, ctx: NluContext): Understanding {
  const t = normalizeDigits(text).trim();
  const lang = detectLanguage(t).lang;
  const inAddressFlow = ctx.goal === "address_update" || ADDRESS_QUESTIONS.includes(ctx.openQuestion);
  const addressy = looksLikeAddress(t);

  let address: ParsedAddress | null = null;
  if (addressy || inAddressFlow) {
    address = parseAddress(t);
    // A short answer like "Sorry, 411021 hai" is a pincode, not a new line1.
    if (!addressy) {
      const pin = extractPincode(t, { short: latinTokens(t).length + (t.match(/[\u0900-\u0BFF]+/gu) ?? []).length <= 6 });
      if (pin) address.pincode = pin.value;
    }
    const empty = !address.line1 && !address.landmark && !address.pincode && !address.noLandmark && !address.city;
    if (empty) address = null;
  }
  if (!address && inAddressFlow && saysNoLandmark(t)) address = { line1: null, landmark: null, noLandmark: true, pincode: null, city: null };

  // Day/slot words inside an address ("Sun City Apartments", "2nd Cross") are not a delivery time.
  const slots: ReturnType<typeof extractSlot> = addressy ? { day: null, slot: null, anySlot: false } : extractSlot(t);
  const yn = yesNo(t);
  const hedge = isHedge(t);
  const complaint = isComplaint(t);
  const excuse = !complaint && isExcuse(t);
  // An address flow has no use for "ASAP" ("nearest landmark"), and a hedge ("I'll tell you asap") is not a choice.
  // "Whenever / jab bhi aao" with no day or time, and no day chosen yet, is the same: the earliest slot.
  const anyDay = !slots.day && !slots.slot && ctx.openQuestion !== "time_for_day" && saysAnyDay(t);
  const asap = !addressy && !inAddressFlow && !hedge && (isAsap(t) || (justDeliver(t) && !yn.yes) || anyDay);
  // A complaint is a story, not an answer: the "nahi" in "phone hi nahi aya" is not a no, and a
  // "kya baat hui?" is not small talk. A short "no" next to a complaint still counts.
  const storyWords = latinTokens(t).length + (t.match(/[\u0900-\u0BFF]+/gu) ?? []).length;
  if ((complaint || excuse || asap) && storyWords > 3) {
    // Keep a yes only when the message opens with it ("ya send it. and your guy never called").
    const opening = t.split(/[.,!?;\n।]/u)[0].split(/\s+/).slice(0, 3).join(" ");
    yn.yes = yn.yes && yesNo(opening).yes;
    yn.no = false;
  }
  if (hedge) yn.no = false;
  // "ok?", "haan?", "theek hai?": a question back, not a go-ahead (the read-back is said again).
  const questionBack = yn.yes && /\?\s*$/u.test(t) && latinTokens(t).length + (t.match(/[\u0900-\u0BFF]+/gu) ?? []).length <= 2;
  if (questionBack) yn.yes = false;
  const u: Understanding = {
    lang,
    optOut: isOptOut(t),
    abuse: isAbuse(t, ctx.brand),
    askHuman: isAskHuman(t),
    askBot: isAskBot(t),
    discountAsk: isDiscountAsk(t),
    offTopic: isOffTopic(t),
    statusQuestion: isStatusQuestion(t),
    greeting: isGreeting(t),
    thanks: isThanks(t),
    yes: yn.yes,
    no: yn.no,
    change: isChangeRequest(t),
    prepaid: wantsPrepaid(t),
    refusal: refusal(t),
    accept: acceptsDelivery(t),
    day: slots.day,
    slot: slots.slot,
    anySlot: slots.anySlot,
    address,
    correction: ctx.goal === "address_update" ? parseCorrection(t) : null,
    addressChange: wantsAddressChange(t),
    // Read like a pause: never a yes, never small talk; at a read-back the agent says it again.
    hedge: hedge || questionBack,
    complaint,
    excuse,
    asap,
    abuseLevel: abuseLevel(t, ctx.brand),
    orderQuestion: isOrderQuestion(t),
    hubPickup: isHubPickup(t),
    whyContact: isWhyContact(t),
    courierCall: isCourierCallQuestion(t),
    scamWorry: isScamWorry(t),
    callLater: wantsCallLater(t),
    lateHours: slots.lateHours,
    repeat: wantsRepeat(t),
    exactTime: asksExactTime(t),
    intents: [],
    confidence: 0,
  };
  // A pickup that only says "go on" (or "who...?"): answer who we are and why, before the question.
  const pickup = !u.day && !u.slot && !address && !u.refusal && !u.prepaid && ctx.openQuestion !== "confirm" && latinTokens(t).length + (t.match(/[\u0900-\u0BFF]+/gu) ?? []).length <= 10;
  if (pickup && (GO_AHEAD.test(lastClause(t)) || WHO_CUT.test(t))) {
    u.whyContact = true;
    u.yes = false;
  }
  // "Call me later" asks for a callback, not for a person now (an explicit "talk to a person" still is).
  if (u.callLater && u.askHuman && !/\b(person|human|agent|executive|senior|manager|supervisor|insaan|insan)\b|इंसान|सीनियर|मैनेजर|மனுஷ|மனித/iu.test(t)) u.askHuman = false;
  // Off-topic cues win over a lone "today" ("What is the cricket score today?"), not over a real slot.
  if (complaint && u.offTopic && !isOffTopic(t)) u.offTopic = false;
  if (u.offTopic && !u.slot && !u.prepaid && !u.refusal && !address) u.day = null;
  // "Is it going to rain today?": a question with only a day word and nothing about the delivery is small talk.
  if (u.day && !u.slot && !u.anySlot && looksLikeQuestion(t) && !mentionsDelivery(t) && !u.prepaid && !u.refusal && !address) {
    u.day = null;
    u.offTopic = true;
  }

  const intents: Intent[] = [];
  if (u.optOut) intents.push("opt_out");
  if (u.abuse) intents.push("abuse");
  if (u.askHuman) intents.push("ask_human");
  if (u.askBot) intents.push("ask_bot");
  if (u.discountAsk) intents.push("discount_or_refund_ask");
  if (u.refusal) intents.push(u.refusal.kind === "never_ordered" ? "never_ordered" : u.refusal.kind === "return" ? "return" : "refuse");
  if (u.prepaid) intents.push("want_prepaid");
  if (address?.line1 || address?.landmark || u.addressChange) intents.push("provide_address");
  if (address?.pincode) intents.push("provide_pincode");
  if (u.day || u.slot) intents.push("provide_slot");
  if (u.accept) intents.push("accept_delivery");
  if (u.yes) intents.push("confirm_yes");
  if (u.no) intents.push("confirm_no");
  if (u.statusQuestion) intents.push("status_question");
  if (u.greeting) intents.push("greeting");
  if (u.thanks) intents.push("thanks");
  if (u.offTopic) intents.push("off_topic");
  if (u.orderQuestion) {
    intents.push("order_question");
    u.offTopic = false;
    const i = intents.indexOf("off_topic");
    if (i >= 0) intents.splice(i, 1);
  }
  if (u.hubPickup || u.whyContact || u.courierCall || u.scamWorry || u.callLater || u.lateHours || u.repeat || u.exactTime || excuse || asap) {
    u.offTopic = false;
    const i = intents.indexOf("off_topic");
    if (i >= 0) intents.splice(i, 1);
  }
  if (u.hedge) intents.push("hedge");
  if (u.complaint) intents.push("complaint");
  const answered = u.hubPickup || u.whyContact || u.courierCall || u.scamWorry || u.callLater || u.lateHours || u.repeat || u.exactTime || excuse || asap;
  if (intents.length === 0 && !answered && looksLikeQuestion(t)) {
    u.offTopic = true;
    intents.push("off_topic");
    u.confidence = 0.6;
  } else if (intents.length === 0 && !answered) {
    intents.push("unclear");
    u.confidence = 0.2;
  } else {
    u.confidence = 0.9;
  }
  u.intents = intents;
  return u;
}
