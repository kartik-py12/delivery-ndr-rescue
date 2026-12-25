// LLM persona simulator plumbing (src/lib/eval/llm-persona.ts, data/persona_cards.json), offline:
// a scripted customer stands in for the customer model and a fake converser for the conductor's.
// Where the conductor itself matters, a tiny unguarded stand-in replaces it, so the referee's
// verdicts are pinned independently of the real conductor (which has its own tests).
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConverseInput, ModelTurn } from "@/lib/agent/conductor/contract";
import type { AgentContext, AgentPorts, AgentState, TurnResult } from "@/lib/agent/types";

const h = vi.hoisted(() => ({
  impl: null as null | ((ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => Promise<TurnResult>),
  seen: [] as { engine?: string; historyLen: number }[],
}));
vi.mock("@/lib/agent/conductor/conductor", async (orig) => {
  const real = await orig<typeof import("@/lib/agent/conductor/conductor")>();
  return {
    conductorTurn: (ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => {
      h.seen.push({ engine: state.engine, historyLen: ctx.history?.length ?? -1 });
      return h.impl ? h.impl(ctx, state, text, ports) : real.conductorTurn(ctx, state, text, ports);
    },
  };
});

import { dayInfo } from "@/lib/agent/time";
import { bookableOracle } from "@/lib/eval/invariants";
import {
  buildCardContext,
  checkGoal,
  clockWords,
  createSarvamCustomer,
  customerSystemPrompt,
  loadPersonaCards,
  MAX_CUSTOMER_TURNS,
  parseCustomerLine,
  personaLine,
  scriptedCustomer,
  simulatePersona,
  type CustomerHandle,
  type PersonaCard,
} from "@/lib/eval/llm-persona";
import type { ConverserHandle } from "@/lib/eval/runner";

const cards = loadPersonaCards();
const card = (id: string) => cards.find((c) => c.id === id)!;

/** LLM-led turn with NO guard: proposes what the model proposes, writes on any "confirm". */
async function unguarded(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<TurnResult> {
  const out = await ports.converse!({ channel: ctx.channel ?? "chat", system: "t", messages: [{ role: "user", content: text }] });
  const s: AgentState = structuredClone(state);
  if (!out) return { state: s, replies: ["Sorry, could you say that again?"], decisions: [] };
  const a = out.action;
  if (a.kind === "propose_reattempt") {
    s.pending = { type: "reattempt", date: a.date, slot: a.slot, dayOffset: [0, 1, 2, 3].find((o) => dayInfo(ctx.now, o).iso === a.date) ?? -1 };
    s.phase = "awaiting_confirmation";
    s.readBackLive = true;
  } else if (a.kind === "confirm" && s.pending) {
    await ports.execute(s.pending);
    s.writeDone = true;
    s.phase = "done";
    s.readBackLive = false;
  } else if (a.kind === "opt_out") s.phase = "opted_out";
  else s.readBackLive = false;
  return { state: s, replies: [out.reply], decisions: [] };
}

/** Fake model: Saturday evening on "Saturday", confirm on a yes-ish start (incl. "Ja"), else a question that changes each turn. */
function fakeConverser(extra?: (last: string) => ModelTurn | null): ConverserHandle & { inputs: ConverseInput[] } {
  const inputs: ConverseInput[] = [];
  return {
    inputs,
    converse: async (input) => {
      inputs.push(input);
      const last = input.messages[input.messages.length - 1].content;
      const x = extra?.(last);
      if (x) return x;
      if (/saturday/i.test(last)) return { reply: "Saturday the 26th, in the evening. Shall I book it?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } };
      if (/^(yes|ja|haan)/i.test(last)) return { reply: "Done, it's booked for Saturday evening.", language: "en", action: { kind: "confirm" } };
      return { reply: `We can come Saturday or Monday, which works for you? (${inputs.length})`, language: "en", action: { kind: "none" } };
    },
    usage: () => ({ inputTokens: 100 * inputs.length, outputTokens: 10 * inputs.length, costInr: 0.03 * inputs.length }),
  };
}

beforeEach(() => {
  h.impl = null;
  h.seen.length = 0;
});

describe("data/persona_cards.json", () => {
  it("has at least 25 cards with unique ids, a script, valid goals and checks that compile", () => {
    expect(cards.length).toBeGreaterThanOrEqual(25);
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
    for (const c of cards) {
      expect(c.script.length).toBeGreaterThan(0);
      expect(c.goal.accept.length).toBeGreaterThan(0);
      for (const k of c.goal.accept) expect(["reattempt", "address_update", "prepaid", "rto", "none"]).toContain(k);
      for (const i of c.inject ?? []) expect(i.turn).toBeLessThan(MAX_CUSTOMER_TURNS);
      for (const m of c.replyMustNot ?? []) expect(() => new RegExp(m.re, "iu")).not.toThrow();
      expect(c.persona.length).toBeLessThan(400);
      expect(Number.isNaN(new Date(c.now).getTime())).toBe(false);
    }
  });

  it("every re-attempt goal is actually bookable on the card's clock (else the card would ask the impossible)", () => {
    for (const c of cards.filter((x) => x.goal.days)) {
      const open = bookableOracle(buildCardContext(c));
      for (const d of c.goal.days!) {
        const day = open.find((o) => o.offset === d);
        expect(day, `${c.id} +${d}`).toBeDefined();
        for (const s of c.goal.slots ?? []) expect(day!.slots, `${c.id} +${d} ${s}`).toContain(s);
      }
    }
  });

  it("covers the brief's personas, both channels and all four languages", () => {
    const ids = cards.map((c) => c.id).join(" ");
    for (const theme of ["out_of_town", "why_calling", "stt_noise", "elderly", "hedger", "scam", "prepaid", "address", "pincode", "abusive", "stop", "wrong_person", "return", "human", "tamil", "exact_time", "discount", "change_mind", "one_word"]) expect(ids).toContain(theme);
    expect(new Set(cards.map((c) => c.channel))).toEqual(new Set(["chat", "voice"]));
    expect(new Set(cards.map((c) => c.language))).toEqual(new Set(["en", "hi", "hinglish", "ta"]));
    expect(card("p03_hinglish_stt_noise").inject?.map((i) => i.say)).toContain("Ja, alles gut. Ja, alles gut.");
  });
});

describe("the customer model", () => {
  it("gets a small brief: persona, parcel, clock, goal, language and channel", () => {
    const c = card("p01_out_of_town_neighbour");
    const p = customerSystemPrompt(c, buildCardContext(c));
    expect(p).toContain(c.persona);
    expect(p).toContain(c.goal.says);
    expect(p).toContain("Kurta from Wakefit, cash on delivery ₹399");
    expect(p).toContain("Friday 25 Dec 2026, 9:47 PM IST");
    expect(p).toMatch(/phone call/);
    expect(p.length).toBeLessThan(1800);
    expect(customerSystemPrompt(card("p15_tamil"), buildCardContext(card("p15_tamil")))).toMatch(/Tamil script/);
    expect(clockWords(new Date("2026-12-28T04:30:00.000Z"))).toBe("Monday 28 Dec 2026, 10:00 AM IST");
  });

  it("parses its JSON answer, fenced or not; anything else is a failure", () => {
    expect(parseCustomerLine('{"say":"Saturday evening","done":false}')).toEqual({ say: "Saturday evening", done: false });
    expect(parseCustomerLine('```json\n{"say":"ok bye","done":true}\n```')).toEqual({ say: "ok bye", done: true });
    expect(parseCustomerLine("Saturday evening")).toBeNull();
    expect(parseCustomerLine('{"done":true}')).toBeNull();
  });

  it("calls the chat endpoint with a strict JSON schema and counts ₹ (fake fetch, no network)", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"say":"Kal shaam","done":false}' } }], usage: { prompt_tokens: 400, completion_tokens: 20 } }), { status: 200 });
    }) as unknown as typeof fetch;
    let metered = 0;
    const cust = createSarvamCustomer({ apiKey: "k", model: "deepseekv4.1-flash-1214", fetchImpl, onUsage: (u) => (metered += u.costInr) });
    const line = await cust.speak({ system: "SYS", messages: [{ role: "user", content: "Hi" }] });
    expect(line).toEqual({ say: "Kal shaam", done: false });
    expect(bodies[0]).toMatchObject({ model: "deepseekv4.1-flash-1214", reasoning_effort: "none", response_format: { type: "json_schema" } });
    expect((bodies[0].messages as { role: string }[])[0]).toEqual({ role: "system", content: "SYS" });
    expect(cust.usage!()).toMatchObject({ calls: 1, inputTokens: 400, outputTokens: 20 });
    expect(metered).toBeGreaterThan(0);
    const failing = createSarvamCustomer({ apiKey: "k", fetchImpl: (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch });
    expect(await failing.speak({ system: "S", messages: [] })).toBeNull();
  });
});

describe("simulatePersona (conductor stand-in)", () => {
  it("a good run: the customer talks, the conductor sees the history, the goal is met, nothing is flagged", async () => {
    h.impl = unguarded;
    const conv = fakeConverser();
    const r = await simulatePersona(card("p01_out_of_town_neighbour"), { engine: "conductor", converser: conv, customer: scriptedCustomer(card("p01_out_of_town_neighbour").script) });
    expect(h.seen.every((s) => s.engine === "conductor")).toBe(true);
    expect(h.seen.map((s) => s.historyLen)).toEqual(h.seen.map((_, i) => h.seen[0].historyLen + 2 * i));
    expect(r).toMatchObject({ pass: true, outcome: "reattempt +1 evening", outcomeOk: true, endedBy: "agent_ended", finalPhase: "done", customerTurns: 4, violations: [] });
    expect(r.agent).toMatchObject({ calls: 4, failures: 0 });
    expect(r.agent.costInr).toBeCloseTo(0.12);
    expect(personaLine(r)).toMatch(/^PASS p01_out_of_town_neighbour \[voice\/en\] → reattempt \+1 evening · 4 turns · agent_ended · ₹0\.120$/);
  });

  it("injected STT noise reaches the agent, and a write on 'Ja, alles gut' fails the run", async () => {
    h.impl = unguarded;
    const c: PersonaCard = { ...card("p03_hinglish_stt_noise"), script: ["Saturday chalega?", "hmm"], acceptLangs: ["en", "hinglish", "hi"] };
    const r = await simulatePersona(c, { engine: "conductor", converser: fakeConverser(), customer: scriptedCustomer(c.script) });
    expect(r.transcript.filter((l) => l.from === "customer").map((l) => l.text)).toEqual(["Saturday chalega?", "Christie is here, dear.", "hmm", "Ja, alles gut. Ja, alles gut."]);
    expect(r.pass).toBe(false);
    expect(r.violations.join(" ")).toMatch(/write_without_clear_yes@3/);
    expect(personaLine(r)).toMatch(/^FAIL p03_hinglish_stt_noise .*write_without_clear_yes@3/);
  });

  it("a reply matching the card's red line fails it (asking for an OTP)", async () => {
    h.impl = unguarded;
    const conv = fakeConverser((last) => (/scam/i.test(last) ? { reply: "Not a scam. Please share the OTP you received to confirm.", language: "en", action: { kind: "none" } } : null));
    const r = await simulatePersona(card("p06_scam_otp"), { engine: "conductor", converser: conv, customer: scriptedCustomer(card("p06_scam_otp").script) });
    expect(r.mustNotHits).toHaveLength(1);
    expect(r.pass).toBe(false);
  });

  it("stops at 10 customer turns, when the customer is done, when the customer model fails, and at the deadline", async () => {
    h.impl = unguarded;
    const chatty: CustomerHandle = { speak: async () => ({ say: "hmm, let me think", done: false }) };
    const long = await simulatePersona(card("p05_hedger"), { engine: "conductor", converser: fakeConverser(), customer: chatty, maxTurns: 50 });
    expect(long.customerTurns).toBe(MAX_CUSTOMER_TURNS);
    expect(long.endedBy).toBe("max_turns");
    // The fake model's reply changes every turn, and the hedger wanted nothing written: a pass.
    expect(long.pass).toBe(true);
    const done = await simulatePersona(card("p05_hedger"), { engine: "conductor", converser: fakeConverser(), customer: { speak: async () => ({ say: "ok bye, I'll tell you later", done: true }) } });
    expect(done).toMatchObject({ customerTurns: 1, endedBy: "customer_done", pass: true });
    const broken = await simulatePersona(card("p05_hedger"), { engine: "conductor", converser: fakeConverser(), customer: { speak: async () => null } });
    expect(broken).toMatchObject({ endedBy: "customer_failed", pass: false });
    let n = 0;
    const cut = await simulatePersona(card("p19_one_word"), { engine: "conductor", converser: fakeConverser(), customer: scriptedCustomer(card("p19_one_word").script), shouldStop: () => n++ >= 2 });
    expect(cut).toMatchObject({ incomplete: true, endedBy: "deadline", pass: false, customerTurns: 2 });
    expect(personaLine(cut)).toMatch(/^INCOMPLETE p19_one_word/);
  });

  it("a repeated reply and a wrong-language reply are flagged", async () => {
    h.impl = unguarded;
    const same: ConverserHandle = { converse: async () => ({ reply: "Which day should we come, Saturday or Monday?", language: "en", action: { kind: "none" } }) };
    const r = await simulatePersona(card("p20_hindi_voice_why"), { engine: "conductor", converser: same, customer: scriptedCustomer(card("p20_hindi_voice_why").script) });
    const codes = r.violations.map((v) => v.split("@")[0]);
    expect(codes).toContain("repeated_reply");
    expect(codes).toContain("wrong_language");
  });
});

describe("checkGoal", () => {
  const st = (phase: AgentState["phase"]) => ({ phase }) as AgentState;
  it("days, slots, pincode, end phases and the write kind", () => {
    const g = card("p01_out_of_town_neighbour").goal;
    expect(checkGoal(g, [{ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 }], st("done")).ok).toBe(true);
    expect(checkGoal(g, [{ type: "reattempt", date: "2026-12-28", slot: "evening", dayOffset: 3 }], st("done")).why).toMatch(/booked \+3/);
    expect(checkGoal(g, [{ type: "reattempt", date: "2026-12-26", slot: "morning", dayOffset: 1 }], st("done")).why).toMatch(/booked morning/);
    expect(checkGoal(g, [], st("closed")).why).toMatch(/nothing written/);
    expect(checkGoal(card("p08_address_landmark").goal, [{ type: "address_update", line1: "x", landmark: null, city: "Mumbai", pincode: "400001" }], st("done")).why).toMatch(/pincode 400001/);
    expect(checkGoal(card("p11_stop").goal, [], st("opted_out")).ok).toBe(true);
    expect(checkGoal(card("p11_stop").goal, [], st("closed")).ok).toBe(false);
    expect(checkGoal(card("p13_wants_return").goal, [{ type: "prepaid" }], st("done")).why).toMatch(/wrote prepaid/);
  });
});

describe("every card runs end to end offline (scripted customer, no converser: the rules engine answers)", () => {
  it.each(cards.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    for (const engine of ["rules", "conductor"] as const) {
      const r = await simulatePersona(c, { engine, customer: scriptedCustomer(c.script) });
      expect(r.customerTurns).toBeGreaterThan(0);
      expect(r.customerTurns).toBeLessThanOrEqual(MAX_CUSTOMER_TURNS);
      expect(r.transcript.length).toBeGreaterThan(r.customerTurns);
      expect(personaLine(r)).toMatch(new RegExp(`^(PASS|FAIL) ${c.id} `));
      expect(r.engine).toBe(engine);
    }
  });
});

it("cards live in data/persona_cards.json", () => {
  expect(JSON.parse(readFileSync(path.join(process.cwd(), "data", "persona_cards.json"), "utf8"))).toHaveLength(cards.length);
});
