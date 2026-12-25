// The conductor's guard: every action the model asks for, and every reply it writes, passes here
// before it can change state or reach the customer. See contract.ts for the hard rules.
// SKELETON: signatures are the contract with conductor.ts; the guard helper fills in the bodies.

import type { AgentPorts, Lang, PendingAction } from "../types";
import type { BookableDay, GuardContext, GuardVerdict, ModelAction } from "./contract";

/** The days and slots the customer can book right now (window, no Sunday, open slots, brand slots). */
export function bookableDays(g: Pick<GuardContext, "ctx">): BookableDay[] {
  void g;
  throw new Error("not implemented");
}

/** Checks one action. Async because an address needs a pincode lookup. */
export async function checkAction(g: GuardContext, action: ModelAction, ports: AgentPorts): Promise<GuardVerdict> {
  void g; void action; void ports;
  throw new Error("not implemented");
}

/**
 * Checks the model's reply text. On a fresh proposal (`proposed`), the reply must read the change
 * back; when it doesn't, the canonical read-back is appended. Returns the reply to send.
 */
export function checkReply(
  g: GuardContext,
  reply: string,
  lang: Lang,
  opts: { proposed?: PendingAction },
): { ok: true; reply: string } | Extract<GuardVerdict, { ok: false }> {
  void g; void reply; void lang; void opts;
  throw new Error("not implemented");
}

/** Deterministic overrides that win over the model: STOP words, brand blocked phrases. */
export function forcedAction(g: GuardContext): ModelAction | null {
  void g;
  throw new Error("not implemented");
}

/** A clear yes in English, Hindi, Hinglish or Tamil (script or romanised). Noise and other languages are not. */
export function isClearYes(text: string): boolean {
  void text;
  throw new Error("not implemented");
}

/** "wait", "hold on", "ek minute", "ruko", "இருங்க"...: not a decision yet. */
export function isHesitation(text: string): boolean {
  void text;
  throw new Error("not implemented");
}

/** The canonical read-back question for a pending change, in the language and channel style. */
export function readBackText(g: Pick<GuardContext, "ctx">, pending: PendingAction, lang: Lang): string {
  void g; void pending; void lang;
  throw new Error("not implemented");
}
