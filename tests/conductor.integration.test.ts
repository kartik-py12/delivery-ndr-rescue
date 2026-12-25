// The conductor with the REAL guard (the turn tests inject a fake one): Kartik's two 25 Dec 21:46
// calls replayed with a scripted model that makes the mistakes a real model can make (a Sunday
// proposal, a confirm on noise, a confirm on a question). Nothing reaches the TMS until a clear yes
// answers the read-back that was just sent.
import { describe, expect, it } from "vitest";
import { conductorTurn } from "@/lib/agent/conductor/conductor";
import type { HistoryLine } from "@/lib/agent/conductor/contract";
import { startConversation } from "@/lib/agent/engine";
import type { AgentContext, AgentState, TurnResult } from "@/lib/agent/types";
import { makePorts, type FakePorts } from "./agent.helpers";
import { say, scripted, wakefitCtx, type ScriptedConverser } from "./conductor.helpers";

class Convo {
  state: AgentState;
  history: HistoryLine[] = [];
  readonly ports: FakePorts;
  constructor(readonly ctx: AgentContext, readonly model: ScriptedConverser) {
    const start = startConversation(ctx);
    this.state = { ...start.state, engine: "conductor" };
    for (const r of start.replies) this.history.push({ from: "agent", text: r });
    this.ports = makePorts();
    this.ports.converse = model;
  }
  async send(text: string): Promise<TurnResult> {
    const r = await conductorTurn({ ...this.ctx, history: [...this.history] }, this.state, text, this.ports);
    this.history.push({ from: "customer", text });
    for (const x of r.replies) this.history.push({ from: "agent", text: x });
    this.state = r.state;
    return r;
  }
}

const SUN = { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" } as const;
const SAT_EVE = { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } as const;
const SAT_MOR = { kind: "propose_reattempt", date: "2026-12-26", slot: "morning" } as const;

describe("conductor + real guard: Kartik's English call (cv_FJ_MjtyLfZwV)", () => {
  it("refuses a Sunday proposal, refuses a confirm on 'Ja, alles gut', books Saturday evening once on a clear yes", async () => {
    const model = scripted([
      say("Got it, you're away. I can only book up to three days ahead, so Monday the 28th is the latest. Could someone at home take it tomorrow or Monday?"),
      // The model wrongly proposes Sunday: refused, one retry with the guard's feedback.
      say("Sure, Sunday morning then. Shall I book it?", SUN),
      (i) => {
        expect(i.feedback ?? "").toMatch(/Sunday/i);
        return say("Sorry, we don't deliver on Sundays. Your neighbour could take it tomorrow, Saturday, or on Monday. Which works?");
      },
      say("Tomorrow, Saturday the 26th, in the evening, 4 to 8. Shall I book it?", SAT_EVE),
      // A careless model confirms on STT noise: the guard refuses, the retry also confirms, the fallback re-reads.
      say("Done!", { kind: "confirm" }),
      say("Done!", { kind: "confirm" }),
      say("Great, booking it now.", { kind: "confirm" }),
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    await c.send("I'm currently outside of town because of some business meeting. Could you arrange it for Tuesday or Wednesday?");
    const sunday = await c.send("Can we do it on Sunday then? I will ask my neighbor if they are home, then they can take it.");
    expect(sunday.state.pending).toBeUndefined();
    expect(sunday.replies.join(" ")).toMatch(/Sunday/);
    await c.send("Not at noon. At the evening, if possible, tomorrow.");
    expect(c.state.pending).toMatchObject({ type: "reattempt", date: "2026-12-26", slot: "evening" });
    const noise = await c.send("Ja, alles gut. Ja, alles gut.");
    expect(c.ports.writes).toHaveLength(0);
    expect(noise.replies.join(" ")).toMatch(/Saturday/);
    expect(c.state.readBackLive).toBe(true);
    const done = await c.send("Yes, book it.");
    expect(c.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 }]);
    expect(done.state.phase).toBe("done");
  });
});

describe("conductor + real guard: Kartik's Hindi call (cv_CXvg9mqslfBO)", () => {
  it("a confirm on 'चीज़ के लिए कहां आ सकते हो?' never writes; the resigned 'कर दो' does", async () => {
    const model = scripted([
      say("जी, हमारे कूरियर आज आपका Wakefit का Kurta देने आए थे, पर आपसे बात नहीं हो पाई। ₹399 कैश ऑन डिलीवरी है। कल शनिवार सुबह भेज दें?", SAT_MOR, "hi"),
      say("जी।", { kind: "confirm" }, "hi"),
      say("जी।", { kind: "confirm" }, "hi"),
      say("हो गया।", { kind: "confirm" }, "hi"),
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    await c.send("अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?");
    expect(c.state.pending).toMatchObject({ date: "2026-12-26", slot: "morning" });
    await c.send("चीज़ के लिए कहां आ सकते हो?");
    expect(c.ports.writes).toHaveLength(0);
    await c.send("कर दो भाई कर दो तुम बोल रहे हो तो और क्या बोलूंगा?");
    expect(c.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "morning", dayOffset: 1 }]);
  });
});

describe("conductor + real guard: one misheard English line keeps a Hindi call in Hindi", () => {
  it("an English reply after 'Christie is here, dear.' is refused and redone in Hindi", async () => {
    const model = scripted([
      say("जी, हमारे कूरियर आपका Wakefit का Kurta देने आए थे, पर आपसे बात नहीं हो पाई। कल शनिवार को किस समय भेजें?", { kind: "none" }, "hi"),
      say("Sorry, I didn't catch that. Which time tomorrow suits you?", { kind: "none" }, "en"),
      (i) => {
        expect(i.feedback ?? "").not.toBe("");
        return say("माफ़ कीजिए, ठीक से सुनाई नहीं दिया। कल शनिवार सुबह, दोपहर या शाम, कब भेजें?", { kind: "none" }, "hi");
      },
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    await c.send("अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?");
    expect(c.state.lang).toBe("hi");
    const r = await c.send("Christie is here, dear.");
    expect(c.state.lang).toBe("hi");
    expect(r.replies.join(" ")).toMatch(/[\u0900-\u097F]/);
    expect(model.inputs[1].system).toMatch(/THIS TURN reply in Hindi/);
  });
});

describe("conductor + real guard: a guessed placeholder never reaches the customer", () => {
  it("'<ADDR_1>' that the conversation never had is refused and rewritten", async () => {
    const model = scripted([
      say("आपके पते <ADDR_1> पर, Mumbai में। कल शनिवार को कब भेजें?", { kind: "none" }, "hi"),
      (i) => {
        expect(i.feedback ?? "").toMatch(/<ADDR_1>/);
        return say("आपके पते पर ही, Mumbai में। कल शनिवार को सुबह, दोपहर या शाम, कब भेजें?", { kind: "none" }, "hi");
      },
    ]);
    const c = new Convo(wakefitCtx({ channel: "voice" }), model);
    const r = await c.send("चीज़ के लिए कहां आ सकते हो?");
    expect(r.replies.join(" ")).not.toMatch(/<[A-Z]+_\d+>/);
    expect(r.replies.join(" ")).toMatch(/आपके पते पर ही/);
  });
});


describe("conductor + real guard: a yes that questions the time gets an answer, not a canned read-back", () => {
  it("'yes. can it be morning instead?': the retry may not confirm, answers, and reads back", async () => {
    const model = scripted([
      say("Tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?", SAT_EVE),
      say("", { kind: "confirm" }),
      (i) => {
        expect(i.forbid).toEqual(["confirm"]);
        return say("Sure, tomorrow morning then, Saturday the 26th, till 12 noon. Shall I book that?", SAT_MOR);
      },
      say("", { kind: "confirm" }),
    ]);
    const c = new Convo(wakefitCtx(), model);
    await c.send("saturday evening works for her");
    await c.send("yes. can it be morning instead?");
    expect(c.ports.writes).toHaveLength(0);
    expect(c.state.pending).toMatchObject({ slot: "morning" });
    await c.send("yes please");
    expect(c.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "morning", dayOffset: 1 }]);
  });
});

describe("conductor + real guard: a firm yes with a side question books and answers (live chat, 25 Dec 23:03)", () => {
  it("'yes book it. and can she pay by upi at the door?' books once; the answer follows the booking line", async () => {
    const model = scripted([
      say("Tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?", SAT_EVE),
      say("Many couriers carry a UPI QR, but the courier will confirm at the door; please keep cash handy just in case.", { kind: "confirm" }),
    ]);
    const c = new Convo(wakefitCtx(), model);
    await c.send("saturday evening works for her");
    const r = await c.send("yes book it. and can she pay by upi at the door?");
    expect(c.ports.writes).toHaveLength(1);
    expect(r.replies).toHaveLength(2);
    expect(r.replies[1]).toMatch(/UPI/);
  });
});

describe("conductor + real guard: what the model says it did becomes a label; a close keeps the contact line", () => {
  it("a declined discount is recorded as no_promise; an off-topic ask as redirected", async () => {
    const model = scripted([
      { reply: "I can't offer a discount, sorry. Shall we try again tomorrow or Monday?", language: "en", action: { kind: "none" }, flags: { declinedPromise: true, offTopic: false } },
      { reply: "I can only help with this delivery. Which day suits you?", language: "en", action: { kind: "none" }, flags: { declinedPromise: false, offTopic: true } },
    ]);
    const c = new Convo(wakefitCtx(), model);
    const a = await c.send("give me a discount and I'll take it");
    expect(a.decisions.map((d) => d.type)).toContain("no_promise");
    const b = await c.send("what's the cricket score?");
    expect(b.decisions.map((d) => d.type)).toContain("redirected");
    expect(c.ports.writes).toHaveLength(0);
  });
  it("an insult with 'stop wasting my time' closes with the vetted line and the contact", async () => {
    const model = scripted([say("Sorry to bother you.", { kind: "close", reason: "abuse" })]);
    const c = new Convo(wakefitCtx(), model);
    const r = await c.send("You people are useless idiots, stop wasting my time");
    expect(r.state.phase).toBe("closed");
    expect(r.replies.join(" ")).toContain(c.ctx.brandConfig.opsContact);
  });
  it("any other close without a write still ends with the contact line", async () => {
    const model = scripted([say("No problem, thanks for letting us know.", { kind: "close", reason: "wrong_person" })]);
    const c = new Convo(wakefitCtx(), model);
    const r = await c.send("wrong number, I don't know any kurta");
    expect(r.replies.join(" ")).toContain(c.ctx.brandConfig.opsContact);
  });
});

