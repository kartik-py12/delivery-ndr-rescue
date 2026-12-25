// Public types of the conversation engine. AgentState is stored as JSON in conversations.state,
// so it must stay JSON-serialisable (no Dates, Sets or class instances).

import type { BrandConfig, Lang } from "@/lib/brands/config";
import type { ReasonCode, Slot } from "@/lib/tms/types";

export type { Lang, Slot, ReasonCode };

export interface AgentContext {
  awb: string;
  brand: string;
  brandConfig: BrandConfig;
  reason: ReasonCode;
  courierRemark: string;
  codAmount: number;
  itemName: string;
  customerFirstName: string;
  currentAddress: { line1: string; city: string; pincode: string };
  preferredLanguage: string | null;
  /** The only clock the engine reads: keeps every run deterministic and testable. */
  now: Date;
  /** "voice" on a call: questions ask one thing at a time, without clock times, and are not reworded by the model. */
  channel?: "chat" | "voice";
  /** The conversation so far, oldest first, NOT including the new customer message (conductor only;
   *  the rules engine ignores it). Raw text: the conductor masks it before the model sees it. */
  history?: import("./conductor/contract").HistoryLine[];
}

export type Phase =
  | "new"
  | "awaiting_reply"
  | "collecting"
  | "awaiting_confirmation"
  | "done"
  | "handed_off"
  | "opted_out"
  | "closed";

/** What the bot last asked; used to interpret short answers ("yes", "no", "SBI ATM"). */
export type OpenQuestion =
  | "slot"
  | "time_for_day"
  | "day_for_slot"
  | "address"
  | "pincode"
  | "pincode_or_return"
  | "still_want"
  | "prepaid_or_slot"
  | "reattempt_or_return"
  | "confirm"
  | "change_what"
  | "none";

export type Goal = "reattempt" | "address_update" | "prepaid" | "rto";

export type PendingAction =
  | { type: "reattempt"; date: string; slot: Slot; dayOffset: number }
  | { type: "address_update"; line1: string; landmark: string | null; city: string; pincode: string }
  | { type: "prepaid" }
  | { type: "rto"; reason: string };

export interface Draft {
  dayOffset?: number;
  slot?: Slot;
  line1?: string;
  landmark?: string | null;
  landmarkAsked?: boolean;
  city?: string;
  pincode?: string;
}

export type Outcome =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out"
  | "close_politely"
  | "handed_off"
  | "no_reply"
  | "redirect"
  | "no_promise";

export interface AgentState {
  version: 1;
  /** Which brain runs this conversation (set at the start, never switched halfway). Absent = rules. */
  engine?: import("./conductor/contract").EngineKind;
  phase: Phase;
  lang: Lang;
  goal: Goal | null;
  openQuestion: OpenQuestion;
  pending?: PendingAction;
  draft: Draft;
  counters: { offTopic: number; unclear: number; noPromise: number; turns: number };
  /** The gentle "someone at home may have ordered it" check has been made. */
  refusalChecked: boolean;
  reminderSent: boolean;
  writeDone: boolean;
  /** An apology for a complaint was already given in this conversation (not repeated word for word). */
  apologized?: boolean;
  /** Abusive turns so far: a mild insult is apologised for once; the third abusive turn closes. */
  abuseTurns?: number;
  /** "Why are you calling?" was already answered once (a second ask gets other words). */
  whyAnswered?: boolean;
  /** How many times "why are you calling?" was answered: the answers rotate, so no turn repeats the last. */
  whyCount?: number;
  /** The customer said no to the earliest slot: a repeated day question doesn't offer it again. */
  earliestDeclined?: boolean;
  /** Short hash of the last question asked, so the next turn never asks it again word for word (no text, no PII). */
  lastAsk?: string;
  /** The agent's last message ended with the read-back of `pending`. Only a yes to THAT message
   *  may write: a read-back followed by any other reply (a hedge, an answer, a side question) must be
   *  read back again before a yes counts (Kartik's call, 25 Dec 20:34: "Okay. Wait... Continue" booked). */
  readBackLive?: boolean;
  /** A write the TMS could not take right now; the service retries it in the background. */
  pendingWrite?: PendingAction;
  outcome?: Outcome;
  handoffReason?: string;
  rejectedPincodes: string[];
  /** Serviceability answers already fetched, so one pincode is checked once. */
  checkedPincodes: Record<string, { valid: boolean; serviceable: boolean }>;
}

/** One entry on the shipment timeline. Holds structured fields only, never raw customer text. */
export interface Decision {
  type: string;
  detail: Record<string, unknown>;
}

export type ExecuteResult =
  | { ok: true; paymentLink?: string | null }
  | { ok: false; permanent: boolean; code: string };

export type Intent =
  | "provide_slot"
  | "provide_address"
  | "provide_pincode"
  | "confirm_yes"
  | "confirm_no"
  | "want_prepaid"
  | "refuse"
  | "never_ordered"
  | "return"
  | "accept_delivery"
  | "opt_out"
  | "abuse"
  | "off_topic"
  | "discount_or_refund_ask"
  | "ask_bot"
  | "ask_human"
  | "status_question"
  | "greeting"
  | "thanks"
  | "hedge"
  | "complaint"
  | "order_question"
  | "unclear";

export const INTENTS: Intent[] = [
  "provide_slot",
  "provide_address",
  "provide_pincode",
  "confirm_yes",
  "confirm_no",
  "want_prepaid",
  "refuse",
  "never_ordered",
  "return",
  "accept_delivery",
  "opt_out",
  "abuse",
  "off_topic",
  "discount_or_refund_ask",
  "ask_bot",
  "ask_human",
  "status_question",
  "greeting",
  "thanks",
  "hedge",
  "complaint",
  "order_question",
  "unclear",
];

export type Weekday = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";

/** How customer messages are understood (env NLU_MODE; see src/lib/agent/arbitrate.ts). */
export type NluMode = "rules" | "hybrid" | "llm_first";
/** Which system prompt the LLM gets (env PROMPT_VARIANT): scenario skills, or one combined prompt. */
export type PromptVariant = "skills" | "combined";
export type Confirmation = "yes" | "no" | "none";

/** What the LLM sees: masked text and the dialogue position, never names, phones or addresses. */
export interface LlmUnderstandInput {
  reason: ReasonCode;
  phase: Phase;
  openQuestion: OpenQuestion;
  lang: Lang;
  maskedText: string;
  /** The read-back waiting for a yes, if any (only its type: the details may hold PII). */
  pending?: PendingAction["type"] | null;
  goal?: Goal | null;
}

/** Address pieces as the model returns them: strings that may hold placeholders (<ADDR_1>, <PIN_1>). */
export interface LlmAddress {
  line1: string | null;
  landmark: string | null;
  city: string | null;
  pincode: string | null;
}

/**
 * What the LLM may return: meaning and slot fields only, never reply text. Dates come back as a
 * relative day, a weekday or a calendar date; code turns them into a real date and applies the
 * window / Sunday / past-slot rules.
 */
export interface LlmUnderstanding {
  /** The main intent (first of `intents`); kept for callers that read one label. */
  intent: Intent;
  intents: Intent[];
  language: Lang | null;
  confirmation: Confirmation;
  dayOffset: number | null;
  weekday: Weekday | null;
  nextWeek: boolean;
  explicitDate: { day: number; month: number | null } | null;
  slot: Slot | null;
  anySlot: boolean;
  address: LlmAddress | null;
  wantsPrepaid: boolean;
  refuses: boolean;
  neverOrdered: boolean;
  wantsReturn: boolean;
  acceptsDelivery: boolean;
  abuse: boolean;
  offTopic: boolean;
  discountAsk: boolean;
  asksBot: boolean;
  asksHuman: boolean;
  optOut: boolean;
  changeRequest: boolean;
  /** "I'll think about it", "baad mein batata hu": not a decision yet. */
  hedge?: boolean;
  /** Blames the courier or the service. */
  complaint?: boolean;
  /** Asks about the order itself (which product, how much, AWB). */
  orderQuestion?: boolean;
  /** 0..1, the model's own estimate. */
  confidence: number;
}

export interface AgentPorts {
  /** null = TMS unavailable. */
  checkPincode(pin: string): Promise<{ valid: boolean; serviceable: boolean } | null>;
  execute(action: PendingAction): Promise<ExecuteResult>;
  optOut(): Promise<{ ok: boolean }>;
  understand?(input: LlmUnderstandInput): Promise<LlmUnderstanding | null>;
  /** Optional: pincodes for a place the customer named (India Post directory). Runs on raw text, server-side. */
  suggestPincodes?(text: string, ctx: { city?: string }): PincodeSuggestion | null;
  /** Overrides env NLU_MODE. Default: llm_first when `understand` is set, else rules. */
  nluMode?: NluMode;
  /** Hard cap on one understanding call, after which the rules' reading stands (default 6500 ms). */
  llmTimeoutMs?: number;
  /** Optional: rewrites the turn's template reply in a natural voice (see compose.ts); checked, with the template as fallback. */
  compose?(input: import("./compose").ComposeInput): Promise<string | null>;
  /** "template" sends the vetted templates as they are; "llm" (default when `compose` is set) lets the model reword them. */
  replyMode?: "template" | "llm";
  /** The conductor's model call (conductor/converse.ts). Without it a conductor turn falls back to the rules engine. */
  converse?: import("./conductor/contract").Converser;
}

export interface StartResult {
  state: AgentState;
  replies: string[];
  decisions: Decision[];
}

export interface TurnResult {
  state: AgentState;
  replies: string[];
  /** When the model reworded this turn: the template replies it started from (in memory only, never stored). */
  templates?: string[];
  outcome?: Outcome;
  handoff?: { reason: string };
  decisions: Decision[];
}

export interface PincodeSuggestion {
  place: string;
  candidates: { pincode: string; locality: string; district: string; state: string }[];
}
