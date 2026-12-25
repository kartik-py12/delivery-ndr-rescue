// Replays the two browser calls the founder made on 25 Dec 2026 (19:20 and 19:23 IST), turn by turn,
// through the shared engine: rules only, and with a stub model that returns the readings the ops
// console showed for each turn. Both calls failed in the field: the bot never offered the earliest
// slot, asked "deliver another day or return it?" to a customer who wanted the parcel, offered
// today's evening at 19:25, and closed the call on "are you dumb?" / "pagal hai kya?".
// The end state now: a read-back of the earliest slot, exactly one TMS write on "yes", no abuse
// close, no return offer. Chat and voice contexts both. No network.
import { describe, expect, it } from "vitest";
import { resolveBrandConfig } from "@/lib/brands/config";
import { llmUnderstanding, type RawParse } from "@/lib/agent/llm";
import type { AgentContext } from "@/lib/agent/types";
import { makeCtx, makePorts, run, type Run } from "./agent.helpers";

const AT_1920 = new Date("2026-12-25T13:50:00.000Z"); // Friday 25 Dec, 19:20 IST
const AT_1923 = new Date("2026-12-25T13:53:00.000Z"); // Friday 25 Dec, 19:23 IST

function wakefitCtx(now: Date, lang: "en" | "hinglish", channel: "chat" | "voice"): AgentContext {
  return {
    ...makeCtx("CUSTOMER_NOT_REACHABLE", { now, preferredLanguage: lang, channel, codAmount: 399, customerFirstName: "Guest" }),
    awb: "DLV0000005888",
    brand: "Wakefit",
    brandConfig: resolveBrandConfig("Wakefit"),
  };
}

// ---- call 1 (English)
const CALL1 = [
  "why do you need to come? What's the scene? Like, you are coming... Like, we are calling from Kurta from Wakefit. But, like, why do you need to come? Where do you need to come? What's the scene here?",
  "Like that's what I'm asking. Like, but, like, do you guys do this, like, before delivering anything to the customer, you call them and, like, you ask, right, when shall we come? Like, what's the scene here? I have no context around, like, why are you calling?",
  "No. I I need that, Kurta. Like, I I need it to be delivered, but I'm not understanding why you are not delivering it and calling me to ask when should we deliver.",
  "Deliver it as soon as possible.",
  "Bro, that's what I'm saying. They deliver it ASAP.",
  "Are you dumb or what?",
];
// The readings the console showed (call 1).
const CALL1_READS: Partial<RawParse>[] = [
  { intents: ["status_question", "order_question", "unclear"], confidence: 0.6 },
  { intents: ["status_question", "complaint"], confidence: 0.7 },
  { intents: ["accept_delivery", "complaint"], accepts_delivery: true, confidence: 0.8 },
  { intents: ["provide_slot"], confidence: 0.7 },
  { intents: ["unclear"], confidence: 0.4 },
  { intents: ["abuse"], abuse: true, confidence: 0.9 },
];

// ---- call 2 (Hinglish opening, the customer switches to Hindi)
const CALL2 = [
  "Alright. Alright. हां यार. Sorry. I'm alright. मैं यार actually क्या था मैं एक meeting में था मतलब उनका phone आया था मेरे को मैं उठा नहीं पाया उनका phone. तो इसलिए available नहीं था मैं.",
  "नहीं नहीं भाई deliver कर दो यह आप एक काम करो और latest कब तक आ सकता है? कितनी जल्दी लेकर आ सकते हो आप? क्या दिन था वह?",
  "हां तो मैंने देखा आपसे simple क्या पुछा कि कौन सा nearest दिन आपके पास आ सकते हो? Simple बोलो ना यार पच्चीस December को आ सकते हैं. पच्चीस को भिजवा दो इसको. पच्चीस को भाई अभी क्या time हो रहा है? अभी जितना जल्दी है उसके भिजवा दो आप.",
  "पहली बात तो शम नहीं श्याम होता है. ठीक है? और अपना तो यार तुमको बोलना तो आता नहीं है और पच्चीस को क्या है श्यामा श्याम हो चुकी अब सात पच्चीस हो रखे हैं कब आओगे अब?",
  "अरे बोल तो रहा हूं मैं deliver कर दे यार तू क्या पागल वागल है क्या? Deliver करो.",
];
const CALL2_READS: Partial<RawParse>[] = [
  { intents: ["complaint"], language: "hi", confidence: 0.6 },
  { intents: ["accept_delivery", "status_question", "order_question"], accepts_delivery: true, language: "hi", confidence: 0.8 },
  // Not shown on the console: the 25th, today, and "send it".
  { intents: ["provide_slot", "accept_delivery"], day: { offset: null, weekday: null, next_week: false, date_day: 25, date_month: 12 }, accepts_delivery: true, language: "hi", confidence: 0.8 },
  { intents: ["complaint", "status_question", "unclear"], language: "hi", confidence: 0.5 },
  { intents: ["accept_delivery", "abuse"], accepts_delivery: true, abuse: true, language: "hi", confidence: 0.85 },
];

const YES_READ: Partial<RawParse> = { intents: ["confirm_yes"], confirmation: "yes", confidence: 0.95 };

function stub(reads: Partial<RawParse>[]) {
  let i = 0;
  return makePorts({
    nluMode: "llm_first",
    understand: () => llmUnderstanding(reads[Math.min(i++, reads.length - 1)]),
  });
}

const reply = (r: Run, i: number) => r.turns[i].replies.join(" ");
const RETURN_OFFER = /return it to Wakefit|Wakefit ko wapas|Wakefit को वापस/;
const EARLIEST_READBACK = /earliest|sabse jaldi|सबसे जल्दी/i;
const SAT_26 = /Saturday, 26 Dec|शनिवार, 26 दिसंबर|Saturday|Shanivar/;

function expectRescued(r: Run, turnsBeforeYes: number) {
  // Never closed for abuse, never offered a return, never offered today's evening (the slot was almost over).
  for (const t of r.turns) {
    expect(t.handoff?.reason).not.toBe("abuse");
    expect(t.decisions.map((d) => d.type)).not.toContain("closed_abuse");
    expect(t.replies.join(" ")).not.toMatch(RETURN_OFFER);
  }
  expect(r.turns.slice(0, turnsBeforeYes).every((t) => t.state.phase !== "closed")).toBe(true);
  // Before the "yes": a read-back of the earliest slot (Saturday morning), nothing written yet.
  const before = r.turns[turnsBeforeYes - 1];
  expect(before.state.phase).toBe("awaiting_confirmation");
  expect(before.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  // Then exactly one TMS write, for that slot.
  expect(r.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "morning", date: "2026-12-26" })]);
  expect(r.state.phase).toBe("done");
}

describe.each(["voice", "chat"] as const)("call 1, English, 19:20 IST (%s)", (channel) => {
  const ctx = wakefitCtx(AT_1920, "en", channel);

  it("rules only: earliest slot read back on 'as soon as possible', no return offer, no abuse close, one write", async () => {
    const r = await run(ctx, [...CALL1, "yes"], makePorts({ nluMode: "rules" }));
    expect(reply(r, 0)).toMatch(/Dellivery/);
    expect(reply(r, 3)).toMatch(EARLIEST_READBACK);
    expect(reply(r, 3)).toMatch(SAT_26);
    // Today's evening (4-8 PM) is never offered at 19:20.
    expect(r.turns.slice(0, 6).map((t) => t.replies.join(" ")).join(" ")).not.toMatch(/Fri(day)?, 25 Dec/);
    // The repeated ASAP gets a different wording, not the same question again.
    expect(reply(r, 4)).not.toBe(reply(r, 3));
    expectRescued(r, 6);
  });

  it("with the model's readings: the same end state", async () => {
    const r = await run(ctx, [...CALL1, "yes"], stub([...CALL1_READS, YES_READ]));
    expect(reply(r, 3)).toMatch(EARLIEST_READBACK);
    // A confused "why are you calling?" is answered, not apologised for as a complaint.
    expect(reply(r, 1)).not.toMatch(/shouldn't have happened/);
    // The insult is heard (no apology: it isn't a complaint) and the read-back comes again, not a goodbye.
    expect(reply(r, 5)).toMatch(/^I hear you/);
    expect(reply(r, 5)).not.toMatch(/sorry/i);
    expect(reply(r, 5)).toMatch(/Saturday/);
    expectRescued(r, 6);
  });

  it("no turn asks the exact same question as the turn before", async () => {
    for (const ports of [makePorts({ nluMode: "rules" }), stub(CALL1_READS)]) {
      const r = await run(ctx, CALL1, ports);
      for (let i = 1; i < r.turns.length; i++) expect(reply(r, i)).not.toBe(reply(r, i - 1));
    }
  });
});

describe.each(["voice", "chat"] as const)("call 2, Hinglish then Hindi, 19:23 IST (%s)", (channel) => {
  const ctx = wakefitCtx(AT_1923, "hinglish", channel);

  it("rules only: the meeting excuse gets understanding, 'kitni jaldi' gets the earliest slot, 'pagal hai kya' does not close", async () => {
    const r = await run(ctx, [...CALL2, "हाँ"], makePorts({ nluMode: "rules" }));
    // An excuse is not a complaint: no apology for our fault, no return offer, the next question.
    expect(reply(r, 0)).toMatch(/कोई बात नहीं|Koi baat nahi/);
    expect(reply(r, 0)).not.toMatch(/खेद|maafi/);
    expect(r.turns[0].decisions.map((d) => d.type)).not.toContain("complaint_acknowledged");
    // "Kitni jaldi la sakte ho?": the earliest slot, read back.
    expect(reply(r, 1)).toMatch(/सबसे जल्दी|Sabse jaldi/);
    expect(r.turns[1].state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
    // "शाम" today is never offered at 19:23.
    expect(r.turns.map((t) => t.replies.join(" ")).join(" ")).not.toMatch(/25 दिसंबर \(आज\)|शाम\?/);
    expectRescued(r, 5);
  });

  it("with the model's readings: the same end state", async () => {
    const r = await run(ctx, [...CALL2, "हाँ"], stub([...CALL2_READS, YES_READ]));
    expect(reply(r, 0)).toMatch(/कोई बात नहीं/);
    expect(reply(r, 0)).not.toMatch(/खेद/);
    expect(reply(r, 1)).toMatch(/सबसे जल्दी/);
    // Asked for the 25th (today) after the evening is nearly over: the earliest slot instead, said plainly.
    expect(reply(r, 2)).toMatch(/शनिवार/);
    expect(reply(r, 2)).not.toMatch(/किस समय आएँ: शाम/);
    expectRescued(r, 5);
  });

  it("no turn asks the exact same question as the turn before", async () => {
    for (const ports of [makePorts({ nluMode: "rules" }), stub(CALL2_READS)]) {
      const r = await run(ctx, CALL2, ports);
      for (let i = 1; i < r.turns.length; i++) expect(reply(r, i)).not.toBe(reply(r, i - 1));
    }
  });
});

// ---- call 4 (English, 20:33 IST): booked on "Okay. Wait... Continue, please" without a fresh read-back.
// The read-back was sent, the caller hedged ("will you reschedule? not sure... I really want it"),
// the bot answered the hedge without restating the read-back, and the next muddled "okay... continue"
// (said partly to someone else) was read as yes and written. The write itself now refuses unless the
// yes answers the read-back sent in the turn just before, and never with "wait / talking to someone".
const AT_2033 = new Date("2026-12-25T15:03:00.000Z"); // Friday 25 Dec, 20:33 IST
const CALL4 = [
  "Sorry. Sorry. Like, bro, I was sleeping at that moment and, like,",
  "my phone was on silent. That's why I missed it out.",
  "Like, will you will you guys be able to come up, like, what's the scene? Like, will you reschedule it or something? Like, not sure. I'd... I I I I really want that parcel.",
  "Okay. Wait. Wait. Wait. Let let me know one thing. Okay. Continue. Sorry. Sorry. I was talking with someone else. Continue, please.",
];
const CALL4_READS: Partial<RawParse>[] = [
  { intents: ["unclear"], confidence: 0.4 },
  { intents: ["unclear"], confidence: 0.4 },
  { intents: ["hedge", "accept_delivery", "status_question"], accepts_delivery: true, hedge: true, confidence: 0.6 },
  { intents: ["confirm_yes"], confirmation: "yes", confidence: 0.8 },
];

describe("Kartik's 20:33 call: no write without a fresh read-back and a clear yes", () => {
  for (const channel of ["chat", "voice"] as const) {
    it(`${channel}, stub model with the live readings: the muddled 'okay... continue' gets the read-back again, nothing written`, async () => {
      let i = 0;
      const ports = makePorts({ nluMode: "llm_first", understand: () => llmUnderstanding(CALL4_READS[Math.min(i++, CALL4_READS.length - 1)]) });
      const r = await run(wakefitCtx(AT_2033, "en", channel), CALL4, ports);
      expect(r.ports.writes).toHaveLength(0);
      expect(r.state.phase).toBe("awaiting_confirmation");
      expect(r.last.decisions.map((d) => d.type)).toContain("write_blocked_needs_readback");
      expect(r.last.replies.join(" ")).toMatch(/Saturday/);
      // Now a clear yes to that read-back books it, exactly once.
      const yes = await handleYes(r, channel);
      expect(yes.writes).toHaveLength(1);
    });
    it(`${channel}, rules: same calls, same result`, async () => {
      const r = await run(wakefitCtx(AT_2033, "en", channel), CALL4, makePorts({ nluMode: "rules" }));
      expect(r.ports.writes).toHaveLength(0);
    });
  }
  it("a yes right after the read-back still books at once (no extra turn on the happy path)", async () => {
    const r = await run(wakefitCtx(AT_2033, "en", "voice"), ["Tomorrow morning please", "Yes, book it"], makePorts({ nluMode: "rules" }));
    expect(r.ports.writes).toHaveLength(1);
  });
});

async function handleYes(r: Run, channel: "chat" | "voice") {
  const { handleCustomerMessage } = await import("@/lib/agent");
  const ports = makePorts({ nluMode: "rules" });
  await handleCustomerMessage(wakefitCtx(AT_2033, "en", channel), r.state, "Yes, book it", ports);
  return ports;
}
