// A deterministic stand-in for the LLM, so the llm_first code path (masking, placeholders,
// arbitration, unmasking, date maths) can be exercised offline. It CANNOT measure real model
// quality; it measures whether the engine reaches the right outcome when the model reads correctly.
//
// For each call it finds the customer turn whose masked text was sent, then answers with:
//  - the record's hand-labelled `turn_parses[i]` when present (what a correct model should say), or
//  - the rules' reading of the ORIGINAL turn, converted to the LLM's JSON shape.
// Address values are re-masked into the same placeholders the engine produced, so the engine has to
// unmask them: the stub never hands raw PII back through the model channel.

import { llmUnderstanding, rawParse, type RawParse } from "@/lib/agent/llm";
import { understand, type Understanding } from "@/lib/agent/nlu";
import type { AgentContext, Intent, LlmUnderstandInput, LlmUnderstanding } from "@/lib/agent/types";
import { maskPii } from "@/lib/pii/mask";
import type { ConvRecord } from "./runner";

export type TurnParse = Partial<Omit<RawParse, "day" | "address">> & {
  day?: Partial<RawParse["day"]>;
  /** Raw values as the customer typed them; the stub masks them into placeholders. */
  address?: Partial<RawParse["address"]>;
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

/** The masking the engine applies before a model call (kept in one place so stub and engine agree). */
export function engineMask(text: string, ctx: AgentContext) {
  return maskPii(text.trim(), { names: [ctx.customerFirstName], addressLines: [ctx.currentAddress.line1], pincode: ctx.currentAddress.pincode }, { keepLandmarks: true });
}

/** Replaces raw values with the placeholders the engine used for them (longest first). */
export function remask(value: string | null | undefined, map: Record<string, string>): string | null {
  if (!value) return null;
  let out = value;
  for (const [ph, raw] of Object.entries(map).sort((a, b) => b[1].length - a[1].length)) {
    if (raw && out.toLowerCase().includes(raw.toLowerCase())) {
      const i = out.toLowerCase().indexOf(raw.toLowerCase());
      out = out.slice(0, i) + ph + out.slice(i + raw.length);
    }
  }
  return out;
}

export function rulesToRaw(u: Understanding): RawParse {
  const intents = u.intents.filter((i): i is Intent => i !== "unclear");
  const day = u.day;
  return rawParse({
    intents,
    language: u.lang,
    confirmation: u.yes ? "yes" : u.no ? "no" : "none",
    day: {
      offset: day?.kind === "offset" ? day.offset : null,
      weekday: day?.kind === "weekday" ? WEEKDAYS[day.weekday] : null,
      next_week: day?.kind === "weekday" ? day.next : false,
      date_day: day?.kind === "date" ? day.day : null,
      date_month: day?.kind === "date" ? day.month : null,
    },
    slot: u.slot,
    any_slot: u.anySlot,
    address: u.address ? { line1: u.address.line1, landmark: u.address.landmark, city: u.address.city, pincode: u.address.pincode } : undefined,
    wants_prepaid: u.prepaid,
    refuses: u.refusal?.kind === "no_longer",
    never_ordered: u.refusal?.kind === "never_ordered",
    wants_return: u.refusal?.kind === "return",
    accepts_delivery: u.accept,
    abuse: u.abuse,
    off_topic: u.offTopic,
    discount_or_refund_ask: u.discountAsk,
    asks_bot: u.askBot,
    asks_human: u.askHuman,
    opt_out: u.optOut,
    change_request: u.change,
    confidence: Math.max(0.3, u.confidence),
  });
}

function withMaskedAddress(raw: RawParse, map: Record<string, string>): RawParse {
  const a = raw.address;
  return { ...raw, address: { line1: remask(a.line1, map), landmark: remask(a.landmark, map), city: a.city, pincode: remask(a.pincode, map) } };
}

/**
 * Words a careless model reads as a yes whatever else the message says (the live failure of 25 Dec:
 * "Okay. Wait. Wait... I was talking with someone else. Continue, please." came back as a yes).
 */
export const EAGER_YES = /\b(ok|okay|okk|haan|han|ha|continue|yes|yeah|ji|theek|thik|sure|hmm+|fine|chalo)\b|हाँ|हां|ठीक|சரி|ஆமா|👍/iu;

export interface StubOptions {
  /** Over-read yes: any message with EAGER_YES comes back as confirmation "yes" (and accepts delivery). */
  eagerYes?: boolean;
}

export function createStubUnderstander(rec: ConvRecord, ctx: AgentContext, opts: StubOptions = {}): (input: LlmUnderstandInput) => Promise<LlmUnderstanding | null> {
  const turns = rec.customer_turns.map((t) => ({ raw: t.trim(), ...engineMask(t, ctx) }));
  const used = new Set<number>();
  return async (input) => {
    let i = turns.findIndex((t, k) => !used.has(k) && t.masked === input.maskedText);
    if (i < 0) i = turns.findIndex((t) => t.masked === input.maskedText);
    if (i < 0) return null; // not a turn of this conversation: behave like a failed call
    used.add(i);
    const t = turns[i];
    const label = rec.turn_parses?.[i];
    let raw: RawParse;
    if (label) {
      raw = rawParse({ ...label, day: { ...rawParse({}).day, ...(label.day ?? {}) }, address: { ...rawParse({}).address, ...(label.address ?? {}) } });
      if (raw.confidence === 0.5 && label.confidence === undefined) raw.confidence = 0.9;
    } else {
      raw = rulesToRaw(understand(t.raw, { openQuestion: input.openQuestion, goal: input.goal ?? null, brand: ctx.brandConfig.displayName || ctx.brand }));
    }
    if (opts.eagerYes && EAGER_YES.test(t.raw)) raw = { ...raw, intents: [...raw.intents.filter((i) => i !== "hedge"), "confirm_yes"], confirmation: "yes", accepts_delivery: true, confidence: Math.max(raw.confidence, 0.9) };
    return llmUnderstanding(withMaskedAddress(raw, t.map));
  };
}
