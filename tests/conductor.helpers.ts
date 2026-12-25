// Shared fixtures for the conductor tests (not a test file itself): a bookable list built from the
// calendar rules and a scripted fake converser that records what the model was shown.
import { resolveBrandConfig } from "@/lib/brands/config";
import type { BookableDay, ConverseInput, Converser, ModelAction, ModelTurn } from "@/lib/agent/conductor/contract";
import { dayInfo, dayRulesFor, openSlots, MAX_DAY_OFFSET } from "@/lib/agent/time";
import type { AgentContext } from "@/lib/agent/types";
import { makeCtx } from "./agent.helpers";

/** Friday 25 Dec 2026, 21:46 IST: Kartik's newest calls. Today's slots are over; Sunday 27 is off. */
export const FRI_2146 = new Date("2026-12-25T16:16:00.000Z");

export function wakefitCtx(over: Partial<AgentContext> = {}): AgentContext {
  return {
    ...makeCtx("CUSTOMER_NOT_REACHABLE", { now: FRI_2146, codAmount: 399, customerFirstName: "Kavya Sharma", courierRemark: "Customer not answering calls" }),
    awb: "DLV00000044A5",
    brand: "Wakefit",
    brandConfig: resolveBrandConfig("Wakefit"),
    ...over,
  };
}

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** What guard.bookableDays computes, rebuilt from time.ts so the tests don't depend on guard.ts. */
export function fakeBookable(ctx: AgentContext): BookableDay[] {
  const r = dayRulesFor(ctx.brandConfig);
  const out: BookableDay[] = [];
  for (let o = 0; o <= Math.min(r.maxOffset, MAX_DAY_OFFSET); o++) {
    const slots = openSlots(ctx.now, o, r);
    if (!slots.length) continue;
    const d = dayInfo(ctx.now, o);
    out.push({ offset: o, date: d.iso, label: `${EN_DAYS[d.weekday]}, ${d.day} ${EN_MONTHS[d.month - 1]}`, slots });
  }
  return out;
}

export interface ScriptedConverser extends Converser {
  inputs: ConverseInput[];
}

/** Answers each call with the next scripted turn (a function sees the input; null = model failure). */
export function scripted(turns: (ModelTurn | null | ((i: ConverseInput) => ModelTurn | null))[]): ScriptedConverser {
  const inputs: ConverseInput[] = [];
  let n = 0;
  const f = (async (input: ConverseInput) => {
    inputs.push(input);
    const t = turns[n++];
    if (t === undefined) throw new Error(`converser called more often than scripted (${n})`);
    return typeof t === "function" ? t(input) : t;
  }) as ScriptedConverser;
  f.inputs = inputs;
  return f;
}

export const say = (reply: string, action: ModelAction = { kind: "none" }, language: ModelTurn["language"] = "en"): ModelTurn => ({ reply, language, action });

