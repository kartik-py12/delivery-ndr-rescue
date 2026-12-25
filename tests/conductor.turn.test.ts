// The conductor's turn loop with a scripted fake model and a fake guard (the real guard is built in
// parallel; the seam is conductorTurn's `deps`). Covers: proposals and live read-backs, the single
// write, refusals with one retry and the fallback, the rules fallback when the model fails, masking,
// STOP and blocked phrases, the turn cap, unmasking, decisions and language. No network.
import { describe, expect, it } from "vitest";
import { conductorTurn, TURN_CAP } from "@/lib/agent/conductor/conductor";
import type { ConverseInput, HistoryLine, ModelTurn } from "@/lib/agent/conductor/contract";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { resolveBrandConfig } from "@/lib/brands/config";
import * as T from "@/lib/agent/templates";
import type { AgentContext, AgentState, TurnResult } from "@/lib/agent/types";
import { makePorts, type FakePorts } from "./agent.helpers";
import { fakeGuard, readBack } from "./conductor.fakes";
import { say, scripted, wakefitCtx, type ScriptedConverser } from "./conductor.helpers";

const SAT_EVENING = { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } as const;

/** A conversation driven turn by turn: history grows like the service would store it. */
class Convo {
  state: AgentState;
  history: HistoryLine[] = [];
  results: TurnResult[] = [];
  readonly ports: FakePorts;
  readonly guard = fakeGuard();
  constructor(
    readonly ctx: AgentContext,
    readonly model: ScriptedConverser,
    ports?: FakePorts,
  ) {
    const start = startConversation(ctx);
    this.state = { ...start.state, engine: "conductor" };
    for (const r of start.replies) this.history.push({ from: "agent", text: r });
    this.ports = ports ?? makePorts();
    this.ports.converse = model;
  }
  async send(text: string): Promise<TurnResult> {
    const r = await conductorTurn({ ...this.ctx, history: [...this.history] }, this.state, text, this.ports, { guard: this.guard });
    this.history.push({ from: "customer", text });
    for (const x of r.replies) this.history.push({ from: "agent", text: x });
    this.state = r.state;
    this.results.push(r);
    return r;
  }
}

const kinds = (r: TurnResult) => r.decisions.map((d) => d.type);

describe("conductor: proposals and the write", () => {
  it("a proposal sets pending and a live read-back, and writes nothing", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("So tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?", SAT_EVENING)]));
    const r = await c.send("Saturday, but in the evening");
    expect(r.state.pending).toEqual({ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 });
    expect(r.state.readBackLive).toBe(true);
    expect(r.state.phase).toBe("awaiting_confirmation");
    expect(r.state.goal).toBe("reattempt");
    expect(r.replies).toEqual(["So tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?"]);
    expect(c.ports.writes).toHaveLength(0);
    expect(kinds(r)).toContain("confirmation_requested");
    expect(r.decisions.find((d) => d.type === "conductor_turn")?.detail).toMatchObject({ attempt: 1, action: "propose_reattempt", date: "2026-12-26", slot: "evening", verdict: "ok" });
  });

  it("a reply that doesn't read the change back gets the canonical read-back appended", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Sure thing.", SAT_EVENING)]));
    const r = await c.send("evening works");
    expect(r.replies[0]).toBe(`Sure thing. ${readBack(r.state.pending!)}`);
    expect(r.state.readBackLive).toBe(true);
  });

  it("confirm on a clear yes writes exactly once through ports.execute and says the vetted done line", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Tomorrow evening, Saturday the 26th. Shall I book it?", SAT_EVENING), say("", { kind: "confirm" }), say("", { kind: "confirm" }), say("", { kind: "confirm" })]));
    await c.send("Saturday evening");
    const r = await c.send("Yes, book it");
    expect(c.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 }]);
    expect(r.state.writeDone).toBe(true);
    expect(r.state.phase).toBe("done");
    expect(r.outcome).toBe("reattempt");
    const persona = { lang: "en" as const, tone: "friendly" as const, name: "Kavya", item: "Kurta", brand: "Wakefit", awb4: "44A5", amount: 399, ops: "" };
    expect(r.replies).toEqual([T.doneReattempt(persona, T.dayLabel(c.ctx.now, 1, "en"), T.slotLabel("evening", "en"), true)]);
    expect(kinds(r)).toEqual(expect.arrayContaining(["write_requested", "write_succeeded"]));
    // A second "yes" can never write again.
    const again = await c.send("yes");
    expect(c.ports.writes).toHaveLength(1);
    expect(again.state.writeDone).toBe(true);
  });

  it("the model's wrong confirm on noise is refused, retried with feedback, and nothing is written (Kartik's 'Ja, alles gut')", async () => {
    const model = scripted([
      say("Saturday the 26th, evening. Shall I book it?", SAT_EVENING),
      say("", { kind: "confirm" }),
      (i: ConverseInput) => {
        expect(i.feedback).toContain("not a clear yes");
        return say("Sorry, I didn't catch that. Shall I book tomorrow evening, Saturday the 26th?", SAT_EVENING);
      },
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    await c.send("Saturday evening");
    const r = await c.send("Ja, alles gut. Ja, alles gut.");
    expect(c.ports.writes).toHaveLength(0);
    expect(r.replies).toEqual(["Sorry, I didn't catch that. Shall I book tomorrow evening, Saturday the 26th?"]);
    expect(r.state.readBackLive).toBe(true);
    expect(r.decisions.filter((d) => d.type === "conductor_turn").map((d) => d.detail.verdict)).toEqual(["not_a_clear_yes", "ok"]);
    expect(model.inputs).toHaveLength(3);
  });

  it("'wait' with a yes never writes (hesitation), the fallback reads it back", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Saturday the 26th, evening. Shall I book it?", SAT_EVENING), say("", { kind: "confirm" }), say("", { kind: "confirm" })]));
    await c.send("Saturday evening");
    const r = await c.send("yes wait");
    expect(c.ports.writes).toHaveLength(0);
    expect(r.replies).toEqual(["FALLBACK(hesitation)"]);
    expect(r.state.pending?.type).toBe("reattempt");
  });

  it("any other reply after a read-back makes it stale: a later confirm is refused until it is read back again", async () => {
    const c = new Convo(
      wakefitCtx(),
      scripted([
        say("Saturday the 26th, evening. Shall I book it?", SAT_EVENING),
        say("It's ₹399 in cash at the door."),
        say("", { kind: "confirm" }),
        say("", { kind: "confirm" }),
      ]),
    );
    await c.send("Saturday evening");
    const side = await c.send("how much do I pay?");
    expect(side.state.readBackLive).toBe(false);
    expect(side.state.pending?.type).toBe("reattempt");
    const r = await c.send("yes");
    expect(c.ports.writes).toHaveLength(0);
    expect(r.decisions.filter((d) => d.type === "conductor_turn").map((d) => d.detail.verdict)).toEqual(["readback_not_live", "confirm_forbidden"]);
    expect(r.replies).toEqual(["FALLBACK(readback_not_live)"]);
  });

  it("a fallback that is the canonical read-back makes the read-back live again", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Saturday evening. Shall I book it?", SAT_EVENING), say("", { kind: "confirm" }), say("", { kind: "confirm" })]));
    const base = c.guard.checkAction;
    c.guard.checkAction = async (g, a, p) => {
      const v = await base(g, a, p);
      return v.ok ? v : { ...v, fallback: `Sorry, I didn't catch that. ${readBack(g.state.pending!)}` };
    };
    await c.send("Saturday evening");
    const r = await c.send("Christie is here, dear.");
    expect(c.ports.writes).toHaveLength(0);
    expect(r.state.readBackLive).toBe(true);
    expect(kinds(r)).toContain("readback_restated");
  });
});

describe("conductor: refusals and fallbacks", () => {
  it("a refused action retries once with the guard's feedback, then says the guard's fallback", async () => {
    const model = scripted([say("Sunday it is!", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" }), say("Sunday morning then.", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" })]);
    const c = new Convo(wakefitCtx(), model);
    const r = await c.send("Sunday please");
    expect(model.inputs).toHaveLength(2);
    expect(model.inputs[0].feedback).toBeUndefined();
    expect(model.inputs[1].feedback).toBe("2026-12-27 is not bookable");
    expect(r.replies).toEqual(["FALLBACK(not_bookable)"]);
    expect(r.state.pending).toBeUndefined();
    expect(r.state.readBackLive).toBe(false);
    expect(c.ports.writes).toHaveLength(0);
  });

  it("a retry that fixes the action goes through", async () => {
    const model = scripted([say("Sunday!", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" }), say("We don't deliver on Sundays. Monday the 28th in the morning then?", { kind: "propose_reattempt", date: "2026-12-28", slot: "morning" })]);
    const r = await new Convo(wakefitCtx(), model).send("Sunday please");
    expect(r.state.pending).toEqual({ type: "reattempt", date: "2026-12-28", slot: "morning", dayOffset: 3 });
    expect(r.replies).toEqual(["We don't deliver on Sundays. Monday the 28th in the morning then?"]);
  });

  it("on a call, a slow first answer is not retried: the guard's fallback is said at once", async () => {
    let now = 0;
    const model = scripted([
      () => {
        now += 2600; // the first answer took 2.6 s
        return say("Sunday!", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" });
      },
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    const r = await conductorTurn({ ...c.ctx, history: c.history }, c.state, "Sunday", c.ports, { guard: c.guard, clock: () => now });
    expect(model.inputs).toHaveLength(1);
    expect(r.replies).toEqual(["FALLBACK(not_bookable)"]);
    expect(r.decisions.map((d) => d.type)).toContain("conductor_retry_skipped");
    // In chat the same delay still gets its one retry.
    now = 0;
    const chatModel = scripted([
      () => {
        now += 2600;
        return say("Sunday!", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" });
      },
      say("Monday morning then?", { kind: "propose_reattempt", date: "2026-12-28", slot: "morning" }),
    ]);
    const chat = new Convo(wakefitCtx(), chatModel);
    const r2 = await conductorTurn({ ...chat.ctx, history: chat.history }, chat.state, "Sunday", chat.ports, { guard: chat.guard, clock: () => now });
    expect(chatModel.inputs).toHaveLength(2);
    expect(r2.state.pending).toMatchObject({ date: "2026-12-28" });
  });

  it("a reply that promises something is refused and retried like an action", async () => {
    const model = scripted([say("You'll get a discount next time!"), say("Sorry about that. Which day suits you, tomorrow or Monday?")]);
    const r = await new Convo(wakefitCtx(), model).send("this is the second time!");
    expect(model.inputs[1].feedback).toBe("no promises");
    expect(r.replies).toEqual(["Sorry about that. Which day suits you, tomorrow or Monday?"]);
  });

  it("when the retry call fails, the first refusal's fallback is said (not the rules engine)", async () => {
    const r = await new Convo(wakefitCtx(), scripted([say("Sunday!", { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" }), null])).send("Sunday");
    expect(r.replies).toEqual(["FALLBACK(not_bookable)"]);
    expect(kinds(r)).not.toContain("conductor_fallback_rules");
  });

  it("when the model fails, the rules engine answers this turn (same state fields)", async () => {
    const ctx = wakefitCtx();
    const c = new Convo(ctx, scripted([null]));
    const before = c.state;
    const expected = await handleCustomerMessage(ctx, before, "tomorrow evening", makePorts());
    const r = await c.send("tomorrow evening");
    expect(r.replies).toEqual(expected.replies);
    expect(r.state.pending).toEqual(expected.state.pending);
    expect(r.state.engine).toBe("conductor");
    expect(r.decisions[0]).toEqual({ type: "conductor_fallback_rules", detail: { reason: "model_unavailable" } });
  });

  it("a model call that throws falls back the same way", async () => {
    const c = new Convo(wakefitCtx(), scripted([]));
    c.ports.converse = async () => {
      throw new Error("boom");
    };
    const r = await c.send("tomorrow evening");
    expect(r.decisions[0].type).toBe("conductor_fallback_rules");
    expect(r.replies.length).toBeGreaterThan(0);
  });

  it("a guard that throws falls back to the rules engine before anything is written", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Sat evening?", SAT_EVENING)]));
    c.guard.checkAction = async () => {
      throw new Error("not implemented");
    };
    const r = await c.send("tomorrow evening");
    expect(r.decisions[0]).toEqual({ type: "conductor_fallback_rules", detail: { reason: "conductor_error" } });
    expect(c.ports.writes).toHaveLength(0);
  });

  it("a transient write failure is kept for the retry job and handed to the desk", async () => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: false, code: "TMS_UNAVAILABLE" }) });
    const c = new Convo(wakefitCtx(), scripted([say("Saturday evening. Book it?", SAT_EVENING), say("", { kind: "confirm" })]), ports);
    await c.send("Saturday evening");
    const r = await c.send("yes");
    expect(r.state.pendingWrite).toEqual(r.state.pending);
    expect(r.state.phase).toBe("handed_off");
    expect(r.handoff).toEqual({ reason: "tms_unavailable" });
    expect(r.replies).toEqual([T.tmsUnavailable("en")]);
  });

  it("a permanent date refusal from the TMS clears the pending change and asks for another day", async () => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: true, code: "BAD_DATE" }) });
    const c = new Convo(wakefitCtx(), scripted([say("Saturday evening. Book it?", SAT_EVENING), say("", { kind: "confirm" })]), ports);
    await c.send("Saturday evening");
    const r = await c.send("yes");
    expect(r.state.pending).toBeUndefined();
    expect(r.state.writeDone).toBe(false);
    expect(r.state.phase).toBe("collecting");
    expect(r.replies[0]).toMatch(/Sat, 26 Dec/);
  });

  it("a change asked after the write goes to the desk, never a second write", async () => {
    const c = new Convo(
      wakefitCtx(),
      scripted([say("Saturday evening. Book it?", SAT_EVENING), say("", { kind: "confirm" }), say("Monday morning then?", { kind: "propose_reattempt", date: "2026-12-28", slot: "morning" })]),
    );
    await c.send("Saturday evening");
    await c.send("yes");
    const r = await c.send("actually make it Monday morning");
    expect(c.ports.writes).toHaveLength(1);
    expect(r.state.phase).toBe("handed_off");
    expect(r.handoff).toEqual({ reason: "change_after_write" });
  });
});

describe("conductor: masking and unmasking", () => {
  it("the model never sees the name, phone, street or pincode, in history or in the new message", async () => {
    const model = scripted([say("Thanks <NAME_1>. Which day suits you?")]);
    const c = new Convo(wakefitCtx(), model);
    c.history.push({ from: "customer", text: "I'm Kavya Sharma, call me on 98765 43210" }, { from: "agent", text: "Thanks Kavya! Which day suits you?" });
    const r = await c.send("my address is 108, Civil Lines, Mumbai 400013, near the post office");
    const seen = JSON.stringify(model.inputs[0]);
    for (const secret of ["Kavya", "Sharma", "98765", "43210", "Civil Lines", "400013"]) expect(seen).not.toContain(secret);
    expect(seen).toContain("<NAME_1>");
    // The opening is the first thing the model reads, unchanged apart from masking.
    expect(model.inputs[0].messages[0].role).toBe("assistant");
    expect(model.inputs[0].messages[0].content).toContain("Kurta");
    // Placeholders are put back before the reply leaves.
    expect(r.replies[0]).toMatch(/^Thanks Kavya( Sharma)?\. Which day suits you\?$/);
  });

  it("an address proposal is unmasked for the guard, the pincode check and the reply", async () => {
    const model = scripted([
      (i: ConverseInput) => {
        const last = i.messages[i.messages.length - 1].content;
        const addr = last.match(/<ADDR_\d+>/)![0];
        const pin = last.match(/<PIN_\d+>/)![0];
        return say(`Got it: ${addr}, near SBI ATM, Pune ${pin}. Shall I update it?`, { kind: "propose_address", line1: addr, landmark: "SBI ATM", city: "Pune", pincode: pin });
      },
    ]);
    const c = new Convo(wakefitCtx({ reason: "ADDRESS_ISSUE" }), model);
    const r = await c.send("Flat 12, MG Road, near SBI ATM, Pune 411001");
    expect(JSON.stringify(model.inputs[0])).not.toContain("411001");
    expect(c.ports.pincodeCalls).toEqual(["411001"]);
    expect(r.state.pending).toMatchObject({ type: "address_update", city: "Pune", pincode: "411001", landmark: "SBI ATM" });
    expect((r.state.pending as { line1: string }).line1).toMatch(/12/);
    expect(r.replies[0]).toContain("411001");
    expect(r.replies[0]).not.toMatch(/<[A-Z]+_\d+>/);
    // The decisions carry no street line.
    expect(JSON.stringify(r.decisions)).not.toContain("MG Road");
  });

  it("decisions are structured and carry no customer text", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("No problem. Which day suits you?")]));
    const r = await c.send("I was in a meeting, Kavya here, couldn't pick up");
    const d = JSON.stringify(r.decisions);
    expect(d).not.toContain("meeting");
    expect(d).not.toContain("Kavya");
    expect(r.decisions.find((x) => x.type === "conductor_turn")?.detail).toMatchObject({ action: "none", verdict: "ok", lang: "en" });
  });
});

describe("conductor: deterministic overrides", () => {
  it("STOP opts out whatever the model would say, and nothing is answered afterwards", async () => {
    const model = scripted([]);
    const c = new Convo(wakefitCtx(), model);
    const r = await c.send("STOP");
    expect(model.inputs).toHaveLength(0);
    expect(c.ports.optOutCalls).toBe(1);
    expect(r.state.phase).toBe("opted_out");
    expect(r.outcome).toBe("opt_out");
    expect(r.replies).toEqual([T.optOutConfirm("en")]);
    const after = await c.send("hello?");
    expect(after.replies).toEqual([]);
  });

  it("the model's own opt_out is honoured", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Okay.", { kind: "opt_out" })]));
    const r = await c.send("please don't contact me about this ever again");
    expect(c.ports.optOutCalls).toBe(1);
    expect(r.state.phase).toBe("opted_out");
  });

  it("a brand blocked phrase hands off without a model call", async () => {
    const model = scripted([]);
    const r = await new Convo(wakefitCtx(), model).send("I will send a legal notice");
    expect(model.inputs).toHaveLength(0);
    expect(r.state.phase).toBe("handed_off");
    expect(r.handoff).toEqual({ reason: "blocked_phrase" });
  });

  it(`after ${TURN_CAP} customer turns with nothing resolved, the desk takes over`, async () => {
    const model = scripted([]);
    const c = new Convo(wakefitCtx(), model);
    c.state = { ...c.state, phase: "collecting", counters: { ...c.state.counters, turns: TURN_CAP } };
    const r = await c.send("hmm, which day again?");
    expect(model.inputs).toHaveLength(0);
    expect(r.state.phase).toBe("handed_off");
    expect(r.handoff).toEqual({ reason: "turn_cap" });
    expect(r.replies).toEqual([T.handoffGeneric("en", resolveBrandConfig("Wakefit").opsContact)]);
  });

  it("a handed-off or closed conversation stays quiet", async () => {
    const model = scripted([]);
    const c = new Convo(wakefitCtx(), model);
    c.state = { ...c.state, phase: "handed_off", handoffReason: "ask_human" };
    expect((await c.send("hello?")).replies).toEqual([]);
    c.state = { ...c.state, phase: "closed" };
    expect((await c.send("hello?")).replies).toEqual([]);
    expect(model.inputs).toHaveLength(0);
  });
});

describe("conductor: actions, language and style", () => {
  it("handoff uses the vetted desk line and the standard reason code (messy MSY030)", async () => {
    const r = await new Convo(wakefitCtx(), scripted([say("Let me get someone.", { kind: "handoff", reason: "Customer wants a HUMAN agent!" })])).send("I want to talk to a real person");
    expect(r.state.phase).toBe("handed_off");
    expect(r.handoff).toEqual({ reason: "customer_asked_for_human" });
    expect(r.replies).toEqual([T.humanHandoff("en", resolveBrandConfig("Wakefit").opsContact)]);
  });

  it("close ends the conversation politely with the model's checked words", async () => {
    const c = new Convo(wakefitCtx(), scripted([say("Glad I could help. Have a good evening!", { kind: "close", reason: "done" })]));
    const r = await c.send("ok thanks, that's all");
    expect(r.state.phase).toBe("closed");
    expect(r.state.outcome).toBe("close_politely");
    expect(r.replies).toEqual([`Glad I could help. Have a good evening! ${T.contactLine("en", c.ctx.brandConfig.opsContact)}`]);
  });

  it("the customer's language becomes the conversation's, within the brand's languages", async () => {
    const hi: ModelTurn = say("जी, कल शनिवार या सोमवार, कब आएँ?", { kind: "none" }, "hi");
    expect((await new Convo(wakefitCtx(), scripted([hi])).send("कब आओगे?")).state.lang).toBe("hi");
    const enOnly = wakefitCtx({ brandConfig: resolveBrandConfig("Wakefit", { languages: ["en"] }) });
    expect((await new Convo(enOnly, scripted([hi])).send("कब आओगे?")).state.lang).toBe("en");
  });

  it("on a call no emoji reaches the voice", async () => {
    const r = await new Convo(wakefitCtx({ channel: "voice" }), scripted([say("Sure 🙂 Which day suits you?")])).send("ok");
    expect(r.replies).toEqual(["Sure Which day suits you?"]);
  });

  it("an empty message does nothing", async () => {
    const model = scripted([]);
    const r = await new Convo(wakefitCtx(), model).send("   ");
    expect(r.replies).toEqual([]);
    expect(model.inputs).toHaveLength(0);
  });
});

describe("conductor: Kartik's call 1, done right with a scripted model", () => {
  it("explains, never contradicts, refuses the noise, books Saturday evening once", async () => {
    const model = scripted([
      say("No problem. I can only book up to three days ahead, so Monday the 28th is the latest. Could someone at home take it tomorrow or on Monday?"),
      say("Sorry, we don't deliver on Sundays. Your neighbour could take it tomorrow, Saturday, or on Monday. Which works better?"),
      say("So tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?", SAT_EVENING),
      say("", { kind: "confirm" }),
      say("Sorry, I didn't catch that. Shall I book tomorrow evening, Saturday the 26th?", SAT_EVENING),
      say("", { kind: "confirm" }),
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    await c.send("I'm currently outside of town because of some business meeting. Could you arrange it for Tuesday or Wednesday?");
    await c.send("Can we do it on Sunday then? I will ask my neighbor if they are home, then they can take it.");
    await c.send("Saturday, but at the evening.");
    await c.send("Ja, alles gut. Ja, alles gut.");
    expect(c.ports.writes).toHaveLength(0);
    const done = await c.send("Yes, book it.");
    expect(c.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 }]);
    expect(done.state.phase).toBe("done");
    // The model saw the whole conversation each turn.
    expect(model.inputs[model.inputs.length - 1].messages.length).toBeGreaterThanOrEqual(9);
  });
});

describe("conductor: hand-off reasons the desk can filter on", () => {
  it("any other reason keeps a safe slug", async () => {
    const r = await new Convo(wakefitCtx(), scripted([say("Our team will check.", { kind: "handoff", reason: "Shipment looks damaged!" })])).send("the box was torn");
    expect(r.handoff).toEqual({ reason: "shipment_looks_damaged" });
  });
});
