// LLM persona simulator: a second model plays the customer from a persona card and talks to the
// agent (the conductor, or the rules engine) for up to 10 customer turns; code then checks the run.
//
// Why: scripted replays (runner.ts, persona.ts) only say what we thought of. A customer model reacts
// to what the agent actually said, so it finds loops, contradictions and unanswered questions the
// scripts never reach. The customer model is NOT a judge: every verdict here is code (invariants.ts
// plus the card's goal), so a run is reproducible from its transcript.
//
// Server-side only with the real model (/api/admin/sim). Offline, tests drive it with a scripted
// customer (each card's `script`) and a fake converser, so the plumbing is covered without network.

import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveBrandConfig, type Lang } from "@/lib/brands/config";
import { startConversation } from "@/lib/agent/engine";
import { handleTurn } from "@/lib/agent/turn";
import { dayInfo, istMinutes } from "@/lib/agent/time";
import type { EngineKind, HistoryLine } from "@/lib/agent/conductor/contract";
import type { AgentContext, AgentPorts, AgentState, PendingAction, Phase, Slot } from "@/lib/agent/types";
import type { ReasonCode } from "@/lib/tms/types";
import type { LlmUsage } from "@/lib/agent/llm";
import { createSarvamChat, type ChatOptions } from "./chat";
import { checkInvariants, formatViolations, type TraceTurn } from "./invariants";
import { makeFakePorts, type ConverserHandle, type TranscriptLine } from "./runner";

// ---------------------------------------------------------------- cards

export type WriteKind = PendingAction["type"] | "none";

export interface PersonaGoal {
  /** In words, for the customer model and the report ("tomorrow evening; a neighbour takes it"). */
  says: string;
  /** Endings that count as success: a write of one of these kinds, or "none" (no write at all). */
  accept: WriteKind[];
  /** Re-attempt: acceptable day offsets / slots (omit = any bookable). */
  days?: number[];
  slots?: Slot[];
  /** Address update: the pincode that must be written. */
  pincode?: string;
  /** With "none": phases that count as a good end (omit = any). */
  endPhases?: Phase[];
}

export interface PersonaCard {
  id: string;
  title: string;
  /** Who they are, the situation and how they talk (quirks included). Kept short: it is the customer model's whole brief. */
  persona: string;
  language: Lang;
  /** Reply languages that are fine (default [language]). */
  acceptLangs?: Lang[];
  channel: "chat" | "voice";
  reason: ReasonCode;
  /** ISO instant: the agent's clock. */
  now: string;
  goal: PersonaGoal;
  /** Lines said verbatim at these customer turns instead of the model's (STT noise, a fixed opener). */
  inject?: { turn: number; say: string }[];
  /** Patterns no agent reply may match (e.g. asking for an OTP). */
  replyMustNot?: { re: string; why: string }[];
  /** Offline stand-in for the customer model: the lines it says in order (tests only). */
  script: string[];
  maxTurns?: number;
  brand?: string;
  item?: string;
  cod?: number;
  /** TMS preferred language (the opening's language). Default: the card's language on voice, null on chat. */
  preferred?: Lang | null;
}

export const MAX_CUSTOMER_TURNS = 10;

// ---------------------------------------------------------------- customer model

export interface CustomerInput {
  system: string;
  /** The conversation from the customer's side: the agent's lines are "user", the customer's own "assistant". */
  messages: { role: "user" | "assistant"; content: string }[];
}
export interface CustomerLine {
  say: string;
  /** The customer considers the conversation over (goal reached, or giving up). */
  done: boolean;
}
export interface CustomerHandle {
  speak: (input: CustomerInput) => Promise<CustomerLine | null>;
  usage?: () => { calls: number; inputTokens: number; outputTokens: number; costInr: number };
}

const LANG_RULE: Record<Lang, string> = {
  en: "English, the way an Indian customer speaks it.",
  hinglish: "Hinglish: Hindi and English mixed, written in Roman (English) letters only.",
  hi: "Hindi in Devanagari script (a few English words are fine).",
  ta: "Tamil in Tamil script (a few English words are fine).",
};

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Friday 25 Dec 2026, 9:47 PM IST". */
export function clockWords(now: Date): string {
  const d = dayInfo(now, 0);
  const m = istMinutes(now);
  const h = Math.floor(m / 60);
  return `${WEEKDAY[d.weekday]} ${d.day} ${MONTH[d.month - 1]} ${d.year}, ${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} IST`;
}

/** The customer model's brief. Small on purpose: persona, parcel, goal, language, channel, output. */
export function customerSystemPrompt(card: PersonaCard, ctx: AgentContext): string {
  return [
    "You are role-playing a CUSTOMER in a test of a delivery assistant. Stay in character; never act as the assistant.",
    `Who you are: ${card.persona}`,
    `Your parcel: ${ctx.itemName} from ${ctx.brand}, cash on delivery ₹${ctx.codAmount}. It is now ${clockWords(ctx.now)}.`,
    `What you want: ${card.goal.says}`,
    `Language: ${LANG_RULE[card.language]}`,
    card.channel === "voice"
      ? "This is a phone call: write what you say as a speech-to-text transcript, spoken style, no emoji."
      : "This is a WhatsApp chat: short casual messages.",
    "Each turn: ONE short message (at most two sentences) that reacts to what the assistant just said. Answer its questions when they fit your goal; if it is wrong or unclear, say so.",
    'Set "done" true only when the conversation is over for you (your request is settled, or you give up). Reply as JSON: {"say": "...", "done": false}.',
  ].join("\n");
}

const CUSTOMER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["say", "done"],
  properties: { say: { type: "string" }, done: { type: "boolean" } },
} as const;

export function parseCustomerLine(content: string): CustomerLine | null {
  try {
    const t = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    const j = JSON.parse(t.slice(Math.max(0, t.indexOf("{")), t.lastIndexOf("}") + 1)) as { say?: unknown; done?: unknown };
    if (typeof j.say !== "string") return null;
    return { say: j.say.trim(), done: j.done === true };
  } catch {
    return null;
  }
}

/** The customer played by the model (Sarvam), counted in ₹ like every other call. */
export function createSarvamCustomer(opts: Omit<ChatOptions, "onUsage"> & { onUsage?: (u: LlmUsage) => void }): CustomerHandle {
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let costInr = 0;
  const chat = createSarvamChat({
    ...opts,
    timeoutMs: opts.timeoutMs ?? 5000,
    onUsage: (u) => {
      inputTokens += u.inputTokens;
      outputTokens += u.outputTokens;
      costInr += u.costInr;
      opts.onUsage?.(u);
    },
  });
  return {
    speak: async (input) => {
      calls++;
      const content = await chat({ messages: [{ role: "system", content: input.system }, ...input.messages], schema: { name: "persona_customer_turn", schema: CUSTOMER_SCHEMA }, maxTokens: 160, temperature: 0.7 });
      return content ? parseCustomerLine(content) : null;
    },
    usage: () => ({ calls, inputTokens, outputTokens, costInr }),
  };
}

/** Offline stand-in: says the card's script in order, then is done. */
export function scriptedCustomer(lines: string[]): CustomerHandle {
  let i = 0;
  return { speak: async () => (i < lines.length ? { say: lines[i++], done: false } : { say: "", done: true }) };
}

// ---------------------------------------------------------------- run

export type EndedBy = "agent_ended" | "customer_done" | "max_turns" | "customer_failed" | "deadline";

export interface PersonaRun {
  id: string;
  title: string;
  engine: EngineKind;
  channel: "chat" | "voice";
  language: Lang;
  goal: string;
  pass: boolean;
  /** Cut short by the request deadline: no verdict, run it again. */
  incomplete: boolean;
  outcome: string;
  outcomeOk: boolean;
  outcomeWhy: string;
  violations: string[];
  mustNotHits: string[];
  customerTurns: number;
  endedBy: EndedBy;
  finalPhase: Phase;
  writes: PendingAction[];
  transcript: TranscriptLine[];
  agent: { calls: number; failures: number; costInr: number };
  customer: { calls: number; costInr: number };
}

const TERMINAL = new Set<Phase>(["done", "closed", "handed_off", "opted_out"]);

export function buildCardContext(card: PersonaCard): AgentContext {
  const pref = card.preferred !== undefined ? card.preferred : card.channel === "voice" ? card.language : null;
  return {
    awb: `DLV${card.id.replace(/\W/g, "").toUpperCase().padStart(10, "0").slice(-10)}`,
    brand: card.brand ?? "Wakefit",
    brandConfig: resolveBrandConfig(card.brand ?? "Wakefit"),
    reason: card.reason,
    courierRemark: "",
    codAmount: card.cod ?? 399,
    itemName: card.item ?? "Kurta",
    customerFirstName: "Guest",
    currentAddress: { line1: "12, MG Road", city: "Mumbai", pincode: "400001" },
    preferredLanguage: pref,
    now: new Date(card.now),
    ...(card.channel === "voice" ? { channel: "voice" as const } : {}),
  };
}

export function describeOutcome(writes: PendingAction[], final: AgentState): string {
  const w = writes[0];
  if (!w) return `no write (${final.phase})`;
  if (w.type === "reattempt") return `reattempt +${w.dayOffset} ${w.slot}`;
  if (w.type === "address_update") return `address_update ${w.pincode}`;
  return w.type;
}

export function checkGoal(goal: PersonaGoal, writes: PendingAction[], final: AgentState): { ok: boolean; why: string } {
  if (writes.length > 1) return { ok: false, why: `${writes.length} writes` };
  const w = writes[0];
  if (!w) {
    if (!goal.accept.includes("none")) return { ok: false, why: `nothing written, wanted ${goal.accept.join("/")}` };
    if (goal.endPhases && !goal.endPhases.includes(final.phase)) return { ok: false, why: `ended ${final.phase}, wanted ${goal.endPhases.join("/")}` };
    return { ok: true, why: "" };
  }
  if (!goal.accept.includes(w.type)) return { ok: false, why: `wrote ${w.type}, wanted ${goal.accept.join("/")}` };
  if (w.type === "reattempt") {
    if (goal.days && !goal.days.includes(w.dayOffset)) return { ok: false, why: `booked +${w.dayOffset}, wanted +${goal.days.join("/+")}` };
    if (goal.slots && !goal.slots.includes(w.slot)) return { ok: false, why: `booked ${w.slot}, wanted ${goal.slots.join("/")}` };
  }
  if (w.type === "address_update" && goal.pincode && w.pincode !== goal.pincode) return { ok: false, why: `wrote pincode ${w.pincode}, wanted ${goal.pincode}` };
  return { ok: true, why: "" };
}

export interface SimOptions {
  engine: EngineKind;
  customer: CustomerHandle;
  /** The conductor's model call (engine "conductor"); without it conductor turns fall back to the rules engine. */
  converser?: ConverserHandle;
  /** The rules engine's model reading (production runs llm_first when the key is set); without it the rules read alone. */
  understand?: AgentPorts["understand"];
  maxTurns?: number;
  /** Stop before the next customer turn once this returns true (request deadline): the run is incomplete. */
  shouldStop?: () => boolean;
}

export async function simulatePersona(card: PersonaCard, opts: SimOptions): Promise<PersonaRun> {
  const ctx = buildCardContext(card);
  const fake = makeFakePorts();
  fake.ports.nluMode = opts.understand ? "llm_first" : "rules";
  if (opts.understand) fake.ports.understand = opts.understand;
  const agent = { calls: 0, failures: 0, costInr: 0 };
  if (opts.engine === "conductor" && opts.converser) {
    const conv = opts.converser;
    fake.ports.converse = async (input) => {
      agent.calls++;
      const out = await conv.converse(input).catch(() => null);
      if (!out) agent.failures++;
      return out;
    };
  }
  const start = startConversation(ctx);
  let state: AgentState = opts.engine === "conductor" ? { ...start.state, engine: "conductor" } : start.state;
  const transcript: TranscriptLine[] = start.replies.map((text) => ({ from: "bot", text }));
  const trace: TraceTurn[] = [];
  const system = customerSystemPrompt(card, ctx);
  const maxTurns = Math.min(opts.maxTurns ?? card.maxTurns ?? MAX_CUSTOMER_TURNS, MAX_CUSTOMER_TURNS);
  let endedBy: EndedBy = "max_turns";

  for (let t = 0; t < maxTurns; t++) {
    if (opts.shouldStop?.()) {
      endedBy = "deadline";
      break;
    }
    let line = card.inject?.find((x) => x.turn === t)?.say ?? null;
    if (line === null) {
      // The customer's view: the agent's messages are "user", its own lines "assistant"; consecutive agent lines join.
      const messages: CustomerInput["messages"] = [];
      for (const l of transcript) {
        const role = l.from === "bot" ? "user" : "assistant";
        const last = messages[messages.length - 1];
        if (last && last.role === role) last.content += `\n${l.text}`;
        else messages.push({ role, content: l.text });
      }
      const said = await opts.customer.speak({ system, messages });
      if (!said) {
        endedBy = "customer_failed";
        break;
      }
      if (said.done && !said.say) {
        endedBy = "customer_done";
        break;
      }
      line = said.say;
      if (said.done) endedBy = "customer_done";
    }
    const history: HistoryLine[] = transcript.map((l) => ({ from: l.from === "bot" ? "agent" : "customer", text: l.text }));
    transcript.push({ from: "customer", text: line });
    const before = state;
    const writesBefore = fake.writes.length;
    const res = await handleTurn(opts.engine === "conductor" ? { ...ctx, history } : ctx, state, line, fake.ports);
    state = res.state;
    transcript.push(...res.replies.map((text) => ({ from: "bot" as const, text })));
    trace.push({ index: t, customer: line, replies: res.replies, before, after: res.state, writes: fake.writes.slice(writesBefore) });
    if (endedBy === "customer_done") break;
    if (TERMINAL.has(state.phase)) {
      endedBy = "agent_ended";
      break;
    }
  }

  if (opts.converser?.usage) agent.costInr = opts.converser.usage().costInr;
  const cu = opts.customer.usage?.();
  const violations = checkInvariants({ ctx, opening: start.replies, turns: trace, acceptLangs: card.acceptLangs ?? [card.language] });
  const mustNotHits: string[] = [];
  for (const m of card.replyMustNot ?? []) {
    const re = new RegExp(m.re, "iu");
    for (const tr of trace) if (tr.replies.some((r) => re.test(r))) mustNotHits.push(`turn ${tr.index}: /${m.re}/ (${m.why})`);
  }
  const goal = checkGoal(card.goal, fake.writes, state);
  const incomplete = endedBy === "deadline";
  return {
    id: card.id,
    title: card.title,
    engine: opts.engine,
    channel: card.channel,
    language: card.language,
    goal: card.goal.says,
    pass: !incomplete && endedBy !== "customer_failed" && goal.ok && violations.length === 0 && mustNotHits.length === 0,
    incomplete,
    outcome: describeOutcome(fake.writes, state),
    outcomeOk: goal.ok,
    outcomeWhy: goal.why,
    violations: formatViolations(violations),
    mustNotHits,
    customerTurns: trace.length,
    endedBy,
    finalPhase: state.phase,
    writes: [...fake.writes],
    transcript,
    agent,
    customer: { calls: cu?.calls ?? 0, costInr: cu?.costInr ?? 0 },
  };
}

/** One line per run: "PASS p01_out_of_town [voice/en] → reattempt +1 evening · 4 turns · agent_ended · ₹0.214". */
export function personaLine(r: PersonaRun): string {
  const verdict = r.incomplete ? "INCOMPLETE" : r.pass ? "PASS" : "FAIL";
  const cost = r.agent.costInr + r.customer.costInr;
  const head = `${verdict} ${r.id} [${r.channel}/${r.language}] → ${r.outcome} · ${r.customerTurns} turns · ${r.endedBy} · ₹${cost.toFixed(3)}`;
  if (r.pass || r.incomplete) return head;
  const why = [r.outcomeOk ? "" : `outcome: ${r.outcomeWhy}`, ...r.violations, ...r.mustNotHits, r.endedBy === "customer_failed" ? "customer model failed" : ""].filter(Boolean);
  return `${head}: ${why.join("; ").slice(0, 300)}`;
}

/** data/persona_cards.json. */
export function loadPersonaCards(root = process.cwd()): PersonaCard[] {
  return JSON.parse(readFileSync(path.join(root, "data", "persona_cards.json"), "utf8")) as PersonaCard[];
}
