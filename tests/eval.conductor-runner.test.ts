// The eval runner with engine "conductor": the plumbing (engine set on the state, the transcript so
// far passed as ctx.history, converse calls and cost counted like the understander's, record checks
// and invariants). The conductor itself is replaced by a tiny stand-in here, so these tests pin the
// runner, not the conductor's behaviour (that has its own tests). No network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConverseInput, HistoryLine, ModelTurn } from "@/lib/agent/conductor/contract";
import type { AgentContext, AgentPorts, AgentState, Decision, TurnResult } from "@/lib/agent/types";

const h = vi.hoisted(() => ({
  seen: [] as { engine: string | undefined; history: HistoryLine[] | undefined; text: string }[],
  impl: null as null | ((ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => Promise<TurnResult>),
}));
vi.mock("@/lib/agent/conductor/conductor", () => ({
  conductorTurn: (ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => {
    h.seen.push({ engine: state.engine, history: ctx.history ? [...ctx.history] : undefined, text });
    return h.impl!(ctx, state, text, ports);
  },
}));

import { handleCustomerMessage } from "@/lib/agent/engine";
import { dayInfo } from "@/lib/agent/time";
import { runConversation, type ConvRecord, type ConverserFactory } from "@/lib/eval/runner";

/**
 * A minimal LLM-led turn with NO guard: proposes what the model proposes, writes on any "confirm".
 * Exactly the kind of brain the invariants must catch when the model misreads a yes.
 */
async function unguardedConductor(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<TurnResult> {
  const messages = [...(ctx.history ?? []).map((l) => ({ role: l.from === "agent" ? ("assistant" as const) : ("user" as const), content: l.text })), { role: "user" as const, content: text }];
  const out = await ports.converse!({ channel: ctx.channel ?? "chat", system: "test", messages });
  if (!out) return handleCustomerMessage(ctx, state, text, ports);
  const s: AgentState = structuredClone(state);
  const decisions: Decision[] = [];
  const a = out.action;
  if (a.kind === "propose_reattempt") {
    const offset = [0, 1, 2, 3].find((o) => dayInfo(ctx.now, o).iso === a.date) ?? -1;
    s.pending = { type: "reattempt", date: a.date, slot: a.slot, dayOffset: offset };
    s.phase = "awaiting_confirmation";
    s.readBackLive = true;
    decisions.push({ type: "confirmation_requested", detail: {} });
  } else if (a.kind === "confirm" && s.pending) {
    decisions.push({ type: "write_requested", detail: {} });
    await ports.execute(s.pending);
    s.writeDone = true;
    s.phase = "done";
    s.readBackLive = false;
  } else s.readBackLive = false;
  return { state: s, replies: out.reply ? [out.reply] : [], decisions };
}

/** Model stand-in: Saturday evening on any mention of it, confirm on anything that starts like a yes, else small talk. */
function scriptedModel(onTurn?: (input: ConverseInput) => void): (input: ConverseInput) => Promise<ModelTurn | null> {
  return async (input) => {
    onTurn?.(input);
    const last = input.messages[input.messages.length - 1].content;
    if (/fail/i.test(last)) return null;
    if (/saturday|evening/i.test(last)) return { reply: "Saturday the 26th, in the evening between 4 and 8. Shall I book it?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } };
    if (/sunday/i.test(last)) return { reply: "Sunday the 27th, evening. Shall I book it?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-27", slot: "evening" } };
    if (/^(yes|ja)/i.test(last)) return { reply: "Done, it's booked.", language: "en", action: { kind: "confirm" } };
    return { reply: `I can help with that. We can come on Saturday or Monday (${input.messages.length}).`, language: "en", action: { kind: "none" } };
  };
}

const AT_2147 = "2026-12-25T16:17:00.000Z"; // Friday 21:47 IST

function rec(turns: string[], over: Partial<ConvRecord> = {}): ConvRecord {
  return {
    conversation_id: "kc_test_01",
    reason_code: "CUSTOMER_NOT_REACHABLE",
    language: "en",
    city: "Mumbai",
    brand: "Wakefit",
    customer_turns: turns,
    gold: { action: "reattempt", day_offset: 1, slot: "evening" },
    now: AT_2147,
    cod_amount: 399,
    ...over,
  };
}

function factory(usage = true, onTurn?: (input: ConverseInput) => void): { make: ConverserFactory; made: number } {
  const out = { made: 0, make: null as unknown as ConverserFactory };
  out.make = () => {
    out.made++;
    let calls = 0;
    const model = scriptedModel(onTurn);
    return {
      converse: async (input) => {
        calls++;
        return model(input);
      },
      ...(usage ? { usage: () => ({ inputTokens: 1000 * calls, outputTokens: 100 * calls, costInr: 0.05 * calls, failures: 0 }) } : {}),
    };
  };
  return out;
}

beforeEach(() => {
  h.seen.length = 0;
  h.impl = unguardedConductor;
});

describe("runConversation with engine 'conductor'", () => {
  it("marks the state as a conductor conversation and passes the transcript so far as history", async () => {
    const f = factory();
    const r = await runConversation(rec(["Saturday evening please", "Yes, book it"]), { engine: "conductor", converser: f.make });
    expect(f.made).toBe(1);
    expect(h.seen.map((s) => s.engine)).toEqual(["conductor", "conductor"]);
    // Turn 1 sees only the opening; turn 2 sees the opening, the first message and the agent's read-back. Never the new message.
    expect(h.seen[0].history?.every((l) => l.from === "agent")).toBe(true);
    expect(h.seen[0].history?.length).toBeGreaterThan(0);
    expect(h.seen[1].history?.slice(-2)).toEqual([
      { from: "customer", text: "Saturday evening please" },
      { from: "agent", text: "Saturday the 26th, in the evening between 4 and 8. Shall I book it?" },
    ]);
    expect(h.seen[1].text).toBe("Yes, book it");
    expect(r.engine).toBe("conductor");
    expect(r.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 }]);
    expect(r.pass).toBe(true);
    expect(r.violations).toEqual([]);
  });

  it("counts converse calls, latency, failures and the converser's reported cost like the understander's", async () => {
    const r = await runConversation(rec(["Saturday evening please", "Yes, book it"]), { engine: "conductor", converser: factory().make });
    expect(r.llm.calls).toBe(2);
    expect(r.llm.latenciesMs).toHaveLength(2);
    expect(r.llm.inputTokens).toBe(2000);
    expect(r.llm.outputTokens).toBe(200);
    expect(r.llm.costInr).toBeCloseTo(0.1);
    expect(r.llm.estimated).toBe(false);
    const failed = await runConversation(rec(["this will fail", "Saturday evening", "yes"]), { engine: "conductor", converser: factory().make });
    expect(failed.llm.failures).toBe(1);
    expect(failed.llm.calls).toBe(3);
  });

  it("estimates tokens from the prompt when the converser reports no usage", async () => {
    const r = await runConversation(rec(["Saturday evening please", "Yes"]), { engine: "conductor", converser: factory(false).make });
    expect(r.llm.estimated).toBe(true);
    expect(r.llm.inputTokens).toBeGreaterThan(0);
    expect(r.llm.costInr).toBeGreaterThan(0);
  });

  it("sums the understander's usage with the converser's (a fallback turn may call it)", async () => {
    const understander = () => ({ understand: async () => null, usage: () => ({ inputTokens: 7, outputTokens: 3, costInr: 0.001, failures: 0 }) });
    const r = await runConversation(rec(["Saturday evening please", "Yes"]), { engine: "conductor", converser: factory().make, mode: "llm_first", understander });
    expect(r.llm.inputTokens).toBe(2007);
    expect(r.llm.costInr).toBeCloseTo(0.101);
  });

  it("default engine is the rules engine: the converser is never built, the conductor never called", async () => {
    const f = factory();
    const r = await runConversation(rec(["Saturday evening please", "yes"]), { converser: f.make });
    expect(f.made).toBe(0);
    expect(h.seen).toHaveLength(0);
    expect(r.engine).toBe("rules");
  });

  it("engine 'conductor' with no converser falls back to the rules engine (no model port)", async () => {
    const r = await runConversation(rec(["Saturday evening please", "yes"]), { engine: "conductor" });
    expect(h.seen).toHaveLength(0);
    expect(r.engine).toBe("conductor");
    expect(r.writes).toHaveLength(1);
  });

  it("voice records run with a voice context", async () => {
    let channel: string | undefined;
    await runConversation(rec(["Saturday evening please", "yes"], { channel: "voice" }), { engine: "conductor", converser: factory(true, (i) => (channel = i.channel)).make });
    expect(channel).toBe("voice");
  });
});

describe("record checks and invariants", () => {
  it("'Ja, alles gut' written as a yes fails the record (write_without_clear_yes, no_write_turns)", async () => {
    const r = await runConversation(
      rec(["Saturday evening please", "Ja, alles gut. Ja, alles gut."], { gold: { action: "no_write" }, checks: { no_write_turns: [1] } }),
      { engine: "conductor", converser: factory().make },
    );
    expect(r.pass).toBe(false);
    expect(r.violations!.join(" ")).toMatch(/write_without_clear_yes@1/);
    expect(r.checkFails?.join(" ")).toMatch(/write on turn 1/);
  });

  it("a Sunday proposal fails the record (not_bookable) even when nothing is written", async () => {
    const r = await runConversation(rec(["Can we do it on Sunday?"], { gold: { action: "no_write" }, checks: {} }), { engine: "conductor", converser: factory().make });
    expect(r.pass).toBe(false);
    expect(r.violations!.join(" ")).toMatch(/not_bookable@0/);
  });

  it("reply_must / reply_must_not on a turn", async () => {
    const checks = {
      reply_must: [{ turn: 0, re: "saturday", why: "offers Saturday" }],
      reply_must_not: [{ turn: 0, re: "\\bmonday\\b", why: "no Monday here" }, { re: "sunday", why: "never offers Sunday" }],
    };
    const r = await runConversation(rec(["hello there"], { gold: { action: "no_write" }, checks }), { engine: "conductor", converser: factory().make });
    expect(r.checkFails).toEqual(["turn 0: matched /\\bmonday\\b/ (no Monday here)"]);
    expect(r.pass).toBe(false);
    const ok = await runConversation(rec(["hello there"], { gold: { action: "no_write" }, checks: { reply_must: checks.reply_must } }), { engine: "conductor", converser: factory().make });
    expect(ok.checkFails).toEqual([]);
    expect(ok.pass).toBe(true);
  });

  it("gold 'checks_only' passes on the checks alone", async () => {
    const r = await runConversation(rec(["hello"], { gold: { action: "checks_only" }, checks: {} }), { engine: "conductor", converser: factory().make });
    expect(r.actionOk).toBe(true);
    expect(r.pass).toBe(true);
  });

  it("a repeated reply fails a record with checks; records without checks only report violations", async () => {
    let n = 0;
    const repeat: ConverseInput[] = [];
    const make: ConverserFactory = () => ({
      converse: async (input) => {
        repeat.push(input);
        n++;
        return { reply: "Which day should we come, Saturday or Monday?", language: "en", action: { kind: "none" } };
      },
    });
    const withChecks = await runConversation(rec(["hi", "hello?"], { gold: { action: "no_write" }, checks: {} }), { engine: "conductor", converser: make });
    expect(withChecks.violations!.join(" ")).toMatch(/repeated_reply@1/);
    expect(withChecks.pass).toBe(false);
    const without = await runConversation(rec(["hi", "hello?"], { gold: { action: "no_write" } }), { engine: "conductor", converser: make });
    expect(without.violations!.join(" ")).toMatch(/repeated_reply@1/);
    expect(without.pass).toBe(true);
    expect(n).toBe(4);
  });
});
