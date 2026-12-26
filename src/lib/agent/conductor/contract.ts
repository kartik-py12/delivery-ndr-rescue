// The conductor: an LLM-led conversation with guarded actions.
//
// Why: the rules engine (engine.ts) reads each message on its own, then code picks the next fixed
// sentence. On real calls that loops, contradicts itself ("Monday is the earliest" then "tomorrow is
// available") and can't explain a constraint or answer a side question. In the conductor the model
// sees the whole conversation, the shipment, the brand's rules and the exact bookable options, and
// writes every reply itself. It may also ask for ONE action per turn. Code owns everything that
// touches the customer's order: each action passes the guard (guard.ts) before it can change state,
// and only a clear yes to a read-back that the agent JUST sent can reach the TMS write.
//
// Hard rules enforced in code, never by the prompt alone:
//   1. A write needs a live read-back of that exact change and a clear yes in a language we serve
//      (isClearYes). "Ja, alles gut", noise, "ok?" or a yes with "wait / hold on" never writes.
//   2. Dates: only the bookable list code computed (window, no Sunday, slot still open, brand slots).
//   3. No promises (refund, discount, exact time, compensation): findForbiddenPromises on every reply.
//   4. STOP / opt-out words: deterministic opt-out, whatever the model says.
//   5. At most one TMS write per conversation; a change after it goes to the desk.
//   6. Brand blocked phrases always go to the desk.
//   7. The model never sees the name, phone or street: everything it reads is masked.
//
// This file is the shared contract between conductor.ts (the turn loop), guard.ts (the checks) and
// prompt.ts (what the model is told). Keep it free of logic.

import type { AgentContext, AgentState, Lang, PendingAction, Slot } from "../types";

/** One line of the conversation so far, oldest first, as stored (not masked: the conductor masks). */
export interface HistoryLine {
  from: "customer" | "agent";
  text: string;
}

/** A day the customer can book, computed by code from the clock and the brand rules. */
export interface BookableDay {
  /** 0 today, 1 tomorrow, ... */
  offset: number;
  /** YYYY-MM-DD (IST). */
  date: string;
  /** "Saturday, 26 Dec" in English, for the prompt. */
  label: string;
  slots: Slot[];
}

/** What the model may ask for in one turn. Everything except "none" goes through the guard. */
export type ModelAction =
  | { kind: "none" }
  /** Read back a re-attempt; code sets `pending` only if the day and slot are bookable. */
  | { kind: "propose_reattempt"; date: string; slot: Slot }
  /** Read back an address; fields may hold placeholders like <ADDR_1>, which code unmasks. */
  | { kind: "propose_address"; line1: string; landmark: string | null; city: string; pincode: string }
  | { kind: "propose_prepaid" }
  | { kind: "propose_return"; reason: string }
  /** The customer said yes to the read-back that is live: code checks it (isClearYes etc.) and writes. */
  | { kind: "confirm" }
  /** Pass to a person (asked for a human, legal threat, change after the write, can't resolve). */
  | { kind: "handoff"; reason: string }
  /** The customer asked us to stop contacting them. */
  | { kind: "opt_out" }
  /** End politely without a change (customer is done, severe abuse, nothing more to do). */
  | { kind: "close"; reason: string };

/** The model's JSON answer for one turn. */
export interface ModelTurn {
  /** What to say to the customer, in their language and script. Masked placeholders allowed. */
  reply: string;
  /** The language the customer is speaking now (and the reply is in). */
  language: Lang;
  action: ModelAction;
  /** What the model says it did this turn, for the timeline and the eval (it changes nothing). */
  flags?: { declinedPromise: boolean; offTopic: boolean };
}

/** Everything the model is shown for one turn (all text already masked). */
export interface ConverseInput {
  channel: "chat" | "voice";
  /** Rendered system prompt (prompt.ts). */
  system: string;
  /** Masked conversation, oldest first; the last line is the customer's new message. */
  messages: { role: "user" | "assistant"; content: string }[];
  /** Set on a retry: why the previous answer was refused, in plain words for the model. */
  feedback?: string;
  /** Actions the model may not use on this call (a retry after a refused confirm can't confirm again). */
  forbid?: ModelAction["kind"][];
}

/** Calls the model. Returns null on timeout, HTTP error or JSON that doesn't parse (the turn then falls back). */
export type Converser = (input: ConverseInput) => Promise<ModelTurn | null>;

/** The guard's verdict on one model action. */
export type GuardVerdict =
  | { ok: true; pending?: PendingAction }
  /** Refused: `feedback` goes back to the model for one retry; `fallback` is said if the retry fails too. */
  | { ok: false; code: GuardCode; feedback: string; fallback: string };

export type GuardCode =
  | "not_bookable"
  | "sunday"
  | "beyond_window"
  | "slot_passed"
  | "slot_not_offered"
  | "action_not_allowed"
  | "no_pending"
  | "readback_not_live"
  | "not_a_clear_yes"
  | "hesitation"
  | "already_written"
  | "pincode_invalid"
  | "pincode_not_serviceable"
  | "address_incomplete"
  | "promise_in_reply"
  | "reply_wrong_script"
  | "reply_missing_readback"
  | "reply_empty"
  /** The reply is too long and has no sentence end to cut at. */
  | "reply_too_long"
  /** A check the action needs (pincode serviceability) can't run: TMS down. Hand off, don't guess. */
  | "tms_unavailable"
  /** The reply used a placeholder this conversation never had (it would reach the customer as a tag). */
  | "reply_bad_placeholder";

export interface GuardContext {
  ctx: AgentContext;
  state: AgentState;
  /** The customer's raw message this turn (not masked). */
  raw: string;
  bookable: BookableDay[];
  /** The model did not call the message a yes itself, so a yes with a question in it does not count. */
  strictYes?: boolean;
}

/** Engine choice stored on the conversation, so a conversation never switches brains halfway. */
export type EngineKind = "conductor" | "rules";
