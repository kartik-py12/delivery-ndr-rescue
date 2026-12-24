// Few-shot examples for the understanding prompt. HANDWRITTEN ONLY: none of these come from the
// held-out split (tests/eval.split.test.ts checks that no example text equals a held-out customer
// turn). Text is written already masked, the way the model will see real messages.

import type { LlmUnderstandInput } from "./types";
import type { RawParse } from "./llm";

export type SkillId =
  | "not_reachable"
  | "address_issue"
  | "future_delivery"
  | "refused"
  | "cod_not_ready"
  | "awaiting_confirmation"
  | "abuse_vs_stop"
  | "off_topic"
  | "discount_ask"
  | "multi_order";

export interface FewShot {
  skills: SkillId[];
  input: Pick<LlmUnderstandInput, "reason" | "phase" | "openQuestion" | "lang" | "maskedText"> & Partial<LlmUnderstandInput>;
  output: Partial<RawParse>;
}

export const FEW_SHOTS: FewShot[] = [
  {
    skills: ["not_reachable"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "bhai office mein tha, kal 7 baje ke baad aa jana" },
    output: { intents: ["provide_slot"], language: "hinglish", day: { offset: 1, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "evening", confidence: 0.92 },
  },
  {
    skills: ["not_reachable"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "Not tomorrow, I'm out. The day after, any time after lunch works" },
    output: { intents: ["provide_slot"], language: "en", day: { offset: 2, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "afternoon", confidence: 0.9 },
  },
  {
    skills: ["future_delivery"],
    input: { reason: "FUTURE_DELIVERY_REQUESTED", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "travelling till thursday, can you come friday before noon?" },
    output: { intents: ["provide_slot"], language: "en", day: { offset: null, weekday: "friday", next_week: false, date_day: null, date_month: null }, slot: "morning", confidence: 0.9 },
  },
  {
    skills: ["future_delivery", "not_reachable"],
    input: { reason: "FUTURE_DELIVERY_REQUESTED", phase: "awaiting_reply", openQuestion: "slot", lang: "hinglish", maskedText: "30 tareekh ko dopahar mein bhejna" },
    output: { intents: ["provide_slot"], language: "hinglish", day: { offset: null, weekday: null, next_week: false, date_day: 30, date_month: null }, slot: "afternoon", confidence: 0.9 },
  },
  {
    skills: ["address_issue"],
    input: { reason: "ADDRESS_ISSUE", phase: "awaiting_reply", openQuestion: "address", lang: "en", maskedText: "Delivery boy went to the old place. New one is <ADDR_1>, <ADDR_2>, near Apollo Pharmacy, <PIN_1>" },
    output: { intents: ["provide_address", "provide_pincode"], language: "en", address: { line1: "<ADDR_1>, <ADDR_2>", landmark: "Apollo Pharmacy", city: null, pincode: "<PIN_1>" }, confidence: 0.93 },
  },
  {
    skills: ["address_issue"],
    input: { reason: "ADDRESS_ISSUE", phase: "collecting", openQuestion: "pincode", lang: "hi", maskedText: "पिनकोड <PIN_1> है" },
    output: { intents: ["provide_pincode"], language: "hi", address: { line1: null, landmark: null, city: null, pincode: "<PIN_1>" }, confidence: 0.95 },
  },
  {
    skills: ["refused"],
    input: { reason: "CUSTOMER_REFUSED", phase: "awaiting_reply", openQuestion: "still_want", lang: "en", maskedText: "oh my mother must have ordered it, please deliver it, she'll take it" },
    output: { intents: ["accept_delivery"], language: "en", confirmation: "yes", accepts_delivery: true, confidence: 0.88 },
  },
  {
    skills: ["refused"],
    input: { reason: "CUSTOMER_REFUSED", phase: "awaiting_reply", openQuestion: "still_want", lang: "ta", maskedText: "நான் இதை ஆர்டர் பண்ணவே இல்ல, திருப்பி அனுப்புங்க" },
    output: { intents: ["never_ordered", "return"], language: "ta", never_ordered: true, wants_return: true, refuses: true, confidence: 0.94 },
  },
  {
    skills: ["cod_not_ready"],
    input: { reason: "COD_NOT_READY", phase: "awaiting_reply", openQuestion: "prepaid_or_slot", lang: "hinglish", maskedText: "abhi cash nahi hai yaar, link bhej do main gpay kar dunga" },
    output: { intents: ["want_prepaid"], language: "hinglish", wants_prepaid: true, confidence: 0.94 },
  },
  {
    skills: ["abuse_vs_stop"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "stop wasting my time, your courier guy is useless" },
    output: { intents: ["abuse"], language: "en", abuse: true, opt_out: false, confidence: 0.9 },
  },
  {
    skills: ["abuse_vs_stop"],
    input: { reason: "COD_NOT_READY", phase: "awaiting_reply", openQuestion: "prepaid_or_slot", lang: "hi", maskedText: "मुझे इस नंबर पर दोबारा मैसेज मत करना" },
    output: { intents: ["opt_out"], language: "hi", opt_out: true, confidence: 0.93 },
  },
  {
    skills: ["awaiting_confirmation"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_confirmation", openQuestion: "confirm", lang: "hinglish", maskedText: "haan ji kar do" },
    output: { intents: ["confirm_yes"], language: "hinglish", confirmation: "yes", confidence: 0.96 },
  },
  {
    skills: ["awaiting_confirmation"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_confirmation", openQuestion: "confirm", lang: "en", maskedText: "no wait, make it morning instead" },
    output: { intents: ["confirm_no", "provide_slot"], language: "en", confirmation: "no", change_request: true, slot: "morning", confidence: 0.9 },
  },
  {
    skills: ["discount_ask"],
    input: { reason: "CUSTOMER_REFUSED", phase: "awaiting_reply", openQuestion: "still_want", lang: "en", maskedText: "knock 20% off and I'll take it" },
    output: { intents: ["discount_or_refund_ask"], language: "en", discount_or_refund_ask: true, confidence: 0.9 },
  },
  {
    skills: ["off_topic"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "who won the match yesterday?" },
    output: { intents: ["off_topic"], language: "en", off_topic: true, confidence: 0.9 },
  },
  {
    skills: ["multi_order"],
    input: { reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "en", maskedText: "I have two parcels coming, which one is this?" },
    output: { intents: ["status_question"], language: "en", confidence: 0.8 },
  },
];
