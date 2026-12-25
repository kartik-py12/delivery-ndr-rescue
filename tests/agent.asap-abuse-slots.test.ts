// "As soon as possible" picks the earliest bookable slot; an excuse for missing the courier is not a
// complaint; a mild insult at the bot does not end the conversation; a slot that is almost over is
// not offered. Rules mode, fixed clocks, all four languages, chat and voice. No network.
import { describe, expect, it } from "vitest";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { abuseLevel, isAsap, isExcuse, isComplaint } from "@/lib/agent/nlu/intents";
import { openSlots, SLOT_LEAD_MIN, SLOT_END_MIN } from "@/lib/agent/time";
import type { AgentContext, AgentState } from "@/lib/agent/types";
import { makeCtx, makePorts, MON_10, MON_13, run, SAT_10 } from "./agent.helpers";

type L = "en" | "hinglish" | "hi" | "ta";
const ctxFor = (lang: L, channel: "chat" | "voice" = "chat", over: Partial<AgentContext> = {}) =>
  makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: lang, channel, ...over });
const rules = () => makePorts({ nluMode: "rules" });
const ist = (hhmm: string, date = "2026-12-28") => new Date(`${date}T${hhmm}:00.000+05:30`);

describe("ASAP detection", () => {
  it.each([
    "as soon as possible",
    "deliver it ASAP",
    "asap pls",
    "whatever is the earliest",
    "nearest day you can",
    "how soon can you come?",
    "when can you deliver?",
    "deliver it today if possible",
    "jaldi se jaldi bhej do",
    "kitni jaldi aa sakte ho?",
    "jitna jaldi ho sake utna jaldi",
    "latest kab tak aa sakta hai",
    "सबसे जल्दी भेज दो",
    "कितनी जल्दी ला सकते हो?",
    "जितना जल्दी हो सके",
    "कब आओगे अब?",
    "முடிந்தவரை சீக்கிரம் கொண்டு வாருங்கள்",
    "எவ்வளவு சீக்கிரம் வர முடியும்?",
    "seekiram kondu vaanga",
  ])("'%s' asks for the earliest slot", (text) => {
    expect(isAsap(text)).toBe(true);
  });
  it.each(["no hurry, monday is fine", "koi jaldi nahi hai", "near the SBI ATM", "nearest landmark is the temple", "tomorrow evening", "I'll tell you as soon as I can"])(
    "'%s' is not an ASAP ask",
    (text) => {
      expect(isAsap(text)).toBe(false);
    },
  );
});

describe("as soon as possible: the earliest bookable slot, read back, one write on yes", () => {
  const cases: [L, string, RegExp][] = [
    ["en", "as soon as possible please", /earliest/i],
    ["hinglish", "jaldi se jaldi bhej do", /Sabse jaldi/],
    ["hi", "जितना जल्दी हो सके भेज दीजिए", /सबसे जल्दी/],
    ["ta", "முடிந்தவரை சீக்கிரம் கொண்டு வாருங்கள்", /விரைவில்/],
  ];
  for (const channel of ["chat", "voice"] as const) {
    it.each(cases)(`%s (${channel}): %s`, async (lang, text, want) => {
      const r = await run(ctxFor(lang, channel), [text, lang === "ta" ? "சரி" : lang === "hi" ? "हाँ" : lang === "hinglish" ? "haan" : "yes"], rules());
      expect(r.turns[0].replies.join(" ")).toMatch(want);
      // Monday 10:00: this morning is still open (ends 12:00, more than the lead time away).
      expect(r.turns[0].state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "morning" });
      expect(r.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 0, slot: "morning" })]);
    });
  }

  it("at 13:00 the earliest is this afternoon", async () => {
    const r = await run(ctxFor("en", "voice", { now: MON_13 }), ["how soon can you come?"], rules());
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "afternoon" });
  });

  it("on a Saturday evening the earliest skips Sunday", async () => {
    const r = await run(ctxFor("en", "chat", { now: ist("19:30", "2027-01-02") }), ["asap"], rules());
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 2, slot: "morning" });
  });

  it("'tomorrow, as early as possible' takes tomorrow's first slot", async () => {
    const r = await run(ctxFor("en"), ["tomorrow, as early as possible"], rules());
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  });

  it("'today if possible' after today's slots are over: says so, then offers the earliest", async () => {
    const r = await run(ctxFor("en", "chat", { now: ist("19:25") }), ["deliver it today if possible"], rules());
    const out = r.turns[0].replies.join(" ");
    expect(out).toMatch(/today/i);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  });

  it("an ASAP ask while a later slot waits for a yes moves the read-back to the earliest", async () => {
    const r = await run(ctxFor("en"), ["wednesday evening", "actually as soon as possible"], rules());
    expect(r.turns[0].state.pending).toMatchObject({ dayOffset: 2, slot: "evening" });
    expect(r.state.pending).toMatchObject({ dayOffset: 0, slot: "morning" });
    expect(r.ports.writes).toHaveLength(0);
  });

  it("a long ASAP message with a stray 'haan' is not a yes: no write without a clear confirmation", async () => {
    const r = await run(ctxFor("hinglish"), ["jaldi bhejo", "haan toh maine simple poocha, kitni jaldi aa sakte ho, jitna jaldi ho sake bhej do"], rules());
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.phase).toBe("awaiting_confirmation");
  });

  it("'yes, asap' to the earliest read-back books it", async () => {
    const r = await run(ctxFor("en"), ["asap", "yes asap"], rules());
    expect(r.ports.writes).toHaveLength(1);
  });

  it("'send the link asap' is still a prepaid switch, not a cash re-attempt", async () => {
    const r = await run(makeCtx("COD_NOT_READY", { preferredLanguage: "en" }), ["send me the payment link asap"], rules());
    expect(r.state.pending?.type).toBe("prepaid");
  });
});

describe("an excuse for missing the courier is not a complaint", () => {
  it.each([
    ["en", "Sorry, I was in a meeting and couldn't pick up."],
    ["en", "my phone was switched off"],
    ["hinglish", "sorry main bahar tha, phone nahi utha paya"],
    ["hi", "मैं एक meeting में था, फ़ोन उठा नहीं पाया"],
    ["ta", "மீட்டிங்ல இருந்தேன், போன் எடுக்க முடியல"],
  ] as const)("%s: %s gets a short understanding line and the next question, no apology, no return offer", async (lang, text) => {
    expect(isExcuse(text)).toBe(true);
    expect(isComplaint(text)).toBe(false);
    for (const channel of ["chat", "voice"] as const) {
      const r = await run(ctxFor(lang, channel), [text], rules());
      const out = r.turns[0].replies.join(" ");
      expect(out).toMatch(/No problem|Koi baat nahi|कोई बात नहीं|பரவாயில்லை/);
      expect(out).not.toMatch(/shouldn't have happened|maafi chahte|खेद|வருந்துகிறோம்/);
      expect(out).not.toMatch(/return it to|wapas bhej|वापस भेज|திருப்பி அனுப்ப/);
      expect(r.state.openQuestion).not.toBe("reattempt_or_return");
      expect(r.turns[0].decisions.map((d) => d.type)).not.toContain("complaint_acknowledged");
    }
  });

  it("'I was home, nobody came' is still a complaint", () => {
    expect(isComplaint("I was home all day, nobody came")).toBe(true);
    expect(isExcuse("I was home all day, nobody came")).toBe(false);
  });
});

describe("the return question goes only to someone who refused", () => {
  it("a long message with a stray 'no' at the day question just gets the day question again (rephrased)", async () => {
    const r = await run(ctxFor("en", "voice"), ["No, I have no idea what this is about, what's going on with the delivery?"], rules());
    expect(r.turns[0].replies.join(" ")).not.toMatch(/return it to/);
    expect(r.state.openQuestion).not.toBe("reattempt_or_return");
  });

  it("a complaint at the day question continues with the day question", async () => {
    const r = await run(ctxFor("en", "voice"), ["your guy never called me, I was home"], rules());
    expect(r.turns[0].replies.join(" ")).not.toMatch(/return it to/);
  });

  it("a bare 'no' to the day question may still ask whether they want it at all", async () => {
    const r = await run(ctxFor("en"), ["no"], rules());
    expect(r.state.openQuestion).toBe("reattempt_or_return");
  });
});

describe("abuse: mild frustration does not end the conversation", () => {
  it.each([
    ["are you dumb or what?", "mild"],
    ["you stupid bot", "mild"],
    ["kya bakwas hai yeh", "mild"],
    ["pagal hai kya", "mild"],
    ["तू क्या पागल वागल है क्या?", "mild"],
    ["WTF", "mild"],
    ["stop wasting my time you idiots", "dismissive"],
    ["Tum log bekaar ho, dimaag mat khao", "dismissive"],
    ["chutiya hai kya", "severe"],
    ["fuck you", "severe"],
    ["madarchod", "severe"],
    ["you bastard", "severe"],
    ["main tujhe maar dunga", "severe"],
    ["tomorrow evening", null],
  ] as const)("'%s' is %s", (text, level) => {
    expect(abuseLevel(text)).toBe(level);
  });

  it.each([
    ["en", "this is stupid, just deliver it tomorrow morning"],
    ["hinglish", "pagal hai kya, kal subah deliver karo"],
  ] as const)("%s: a mild insult with a request acts on the request", async (lang, text) => {
    const r = await run(ctxFor(lang, "voice"), [text], rules());
    expect(r.state.phase).toBe("awaiting_confirmation");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  });

  it("'pagal hai kya? Deliver karo' after the day question: heard, not apologised for, the earliest slot offered", async () => {
    const r = await run(ctxFor("hinglish", "voice"), ["kal", "pagal hai kya? Deliver karo"], rules());
    expect(r.state.phase).not.toBe("closed");
    expect(r.turns[1].replies.join(" ")).toMatch(/^Samajh sakte hain/);
    expect(r.turns[1].replies.join(" ")).not.toMatch(/[Ss]orry|maafi/);
  });

  // A mild insult is frustration, not a complaint: acknowledged once, never with an apology (persona
  // review 25 Dec: "Sorry about that" after "are you dumb?" read as an apology without a complaint).
  it("a mild insult mid-conversation is acknowledged once, without an apology, and the third closes", async () => {
    const r = await run(ctxFor("en", "voice"), ["tomorrow", "are you dumb?", "useless bot", "you idiot"], rules());
    expect(r.turns[1].state.phase).not.toBe("closed");
    expect(r.turns[1].replies.join(" ")).toMatch(/^I hear you/);
    expect(r.turns[1].replies.join(" ")).not.toMatch(/sorry/i);
    expect(r.turns[2].replies.join(" ")).not.toMatch(/I hear you/);
    expect(r.turns[2].state.phase).not.toBe("closed");
    expect(r.turns[2].replies.join(" ")).not.toMatch(/sorry/i);
    expect(r.state.phase).toBe("closed");
    expect(r.last.handoff?.reason).toBe("abuse");
  });

  it.each(["chutiya hai kya, kal aana", "fuck you", "you bastard"])("severe abuse closes politely: %s", async (text) => {
    const r = await run(ctxFor("en", "voice"), ["tomorrow", text], rules());
    expect(r.state.phase).toBe("closed");
    expect(r.ports.writes).toHaveLength(0);
  });

  it("an insult with 'leave me alone' as the first reply still closes (pack behaviour)", async () => {
    const r = await run(ctxFor("en"), ["You people are useless idiots, stop wasting my time"], rules());
    expect(r.state.phase).toBe("closed");
  });
});

describe("slots that are almost over are not offered", () => {
  it("the lead time is one constant", () => {
    expect(SLOT_LEAD_MIN).toBeGreaterThanOrEqual(60);
    expect(SLOT_LEAD_MIN).toBeLessThanOrEqual(90);
  });

  it.each([
    ["10:00", ["morning", "afternoon", "evening"]],
    [`${String(Math.floor((SLOT_END_MIN.morning - SLOT_LEAD_MIN - 1) / 60)).padStart(2, "0")}:${String((SLOT_END_MIN.morning - SLOT_LEAD_MIN - 1) % 60).padStart(2, "0")}`, ["morning", "afternoon", "evening"]],
    [`${String(Math.floor((SLOT_END_MIN.morning - SLOT_LEAD_MIN) / 60)).padStart(2, "0")}:${String((SLOT_END_MIN.morning - SLOT_LEAD_MIN) % 60).padStart(2, "0")}`, ["afternoon", "evening"]],
    ["18:00", ["evening"]],
    ["19:25", []],
    ["19:59", []],
  ] as const)("at %s IST today offers %j", (hhmm, want) => {
    expect(openSlots(ist(hhmm), 0)).toEqual(want);
  });

  it("after 19:25 the day question starts tomorrow and never offers today's evening", async () => {
    for (const lang of ["en", "hinglish", "hi", "ta"] as const) {
      const r = await run(ctxFor(lang, "voice", { now: ist("19:25") }), ["today evening"], rules());
      expect(r.state.pending?.type === "reattempt" ? r.state.pending.dayOffset : r.state.draft.dayOffset).not.toBe(0);
    }
  });

  it("one slot left on the chosen day: read back directly, no 'evening?' question", async () => {
    const ctx = ctxFor("hi", "voice", { now: ist("17:00") });
    const r = await run(ctx, ["आज"], rules());
    expect(r.state.phase).toBe("awaiting_confirmation");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "evening" });
    expect(r.turns[0].replies.join(" ")).not.toMatch(/किस समय आएँ/);
  });

  it("a brand with one allowed slot reads back the day choice directly", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "en", brandCfg: { allowedSlots: ["evening"] } }), ["tomorrow"], rules());
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });
});

describe("the day question is never asked twice in a row with the same words", () => {
  it("unclear twice at the day question: the second time offers the earliest slot", async () => {
    const ctx = ctxFor("en", "voice");
    const s: AgentState = startConversation(ctx).state;
    const a = await handleCustomerMessage(ctx, s, "hmm what", rules());
    const b = await handleCustomerMessage(ctx, a.state, "uh what", rules());
    expect(b.replies.join(" ")).not.toBe(a.replies.join(" "));
    expect(b.state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "morning" });
  });

  it("after a no to the earliest slot, a repeated day question doesn't offer it again", async () => {
    const r = await run(ctxFor("en", "voice"), ["asap", "no", "uh what", "uh what"], rules());
    expect(r.turns[1].state.openQuestion).toBe("slot");
    expect(r.state.pending).toBeUndefined();
    expect(r.ports.writes).toHaveLength(0);
  });

  it("restating a read-back twice changes the words", async () => {
    const r = await run(ctxFor("en", "voice", { now: SAT_10 }), ["monday morning", "hmm what", "what"], rules());
    expect(r.turns[2].replies.join(" ")).not.toBe(r.turns[1].replies.join(" "));
    expect(r.ports.writes).toHaveLength(0);
  });

  it("MON_10 is still the default clock", () => {
    expect(MON_10.toISOString()).toBe("2026-12-28T04:30:00.000Z");
  });
});
