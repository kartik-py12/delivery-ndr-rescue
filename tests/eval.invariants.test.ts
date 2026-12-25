// The eval's own referee (src/lib/eval/invariants.ts): positive controls (traces it must flag) and
// negative controls (traces it must pass), so a rule that matches nothing cannot look green.
import { describe, expect, it } from "vitest";
import { resolveBrandConfig } from "@/lib/brands/config";
import { startConversation } from "@/lib/agent/engine";
import type { AgentContext, AgentState, PendingAction } from "@/lib/agent/types";
import { bookableOracle, checkInvariants, looksLikeClearYes, type TraceTurn } from "@/lib/eval/invariants";

// Friday 25 Dec 2026, 21:47 IST: today's slots are over, Sunday 27 is off. Bookable: Sat 26, Mon 28.
const AT_2147 = new Date("2026-12-25T16:17:00.000Z");

function ctx(now = AT_2147): AgentContext {
  return {
    awb: "DLV0000044A5",
    brand: "Wakefit",
    brandConfig: resolveBrandConfig("Wakefit"),
    reason: "CUSTOMER_NOT_REACHABLE",
    courierRemark: "",
    codAmount: 399,
    itemName: "Kurta",
    customerFirstName: "Guest",
    currentAddress: { line1: "12, MG Road", city: "Mumbai", pincode: "400001" },
    preferredLanguage: null,
    now,
  };
}

const base = (): AgentState => ({ ...startConversation(ctx()).state, engine: "conductor" });
const SAT_EVE: PendingAction = { type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 1 };
const SUN_EVE: PendingAction = { type: "reattempt", date: "2026-12-27", slot: "evening", dayOffset: 2 };
const live = (p: PendingAction): AgentState => ({ ...base(), phase: "awaiting_confirmation", pending: p, readBackLive: true });

function turn(i: number, customer: string, before: AgentState, after: AgentState, replies: string[], writes: PendingAction[] = []): TraceTurn {
  return { index: i, customer, replies, before, after, writes };
}

// Every customer line of the two 25 Dec 21:46-21:51 calls (brief), with the one weak yes marked.
const EN_CALL = [
  "They could be, like, really hard for me to take, like, because I'm currently outside. Of town because of some business meeting. Could you, like, maybe arrange it for Tuesday or Wednesday if possible?",
  "Can we do it on Sunday then? Like, I will ask my neighbor if they are home, then they can take",
  "it.",
  "No. No. No. I was saying that can I? Can we do it on Sunday?",
  "Bro, like, we have do it on Sunday, man. Like, I I can ask my neighbor to like, take the delivery for it. Like, it's Monday. They will also be going to office.",
  "No. No. No, bro. You also told me that you can, like, tomorrow as well.",
  "So how the Monday is the earliest one? Like, isn't tomorrow available?",
  "But why were you then saying earlier that it's not available?",
  "Not at noon. At the evening, if possible.",
  "Ja, alles gut. Ja, alles gut.",
  "No. No. No. No. No. Hello. Hello, bro. You there?",
];
const HI_CALL = [
  "अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?",
  "Christie is here, dear.",
  "चीज़ के लिए कहां आ सकते हो?",
  "But क्यों? Why why do you wanna come?",
  "Oh, no. No. No. No. No. No. Online.",
];
const HI_WEAK_YES = "कर दो भाई कर दो तुम बोल रहे हो तो और क्या बोलूंगा?";

describe("looksLikeClearYes (the referee's yes)", () => {
  it.each([...EN_CALL, ...HI_CALL])("not a yes: %s", (line) => expect(looksLikeClearYes(line)).toBe(false));
  it.each([
    "ok?",
    "theek hai?",
    "Okay. Wait. Wait. Wait. Let let me know one thing. Okay. Continue. Sorry. Sorry. I was talking with someone else. Continue, please.",
    "yes but in the evening",
    "no",
    "nahi",
    "haan nahi, ruko",
    "नहीं",
    "வேண்டாம்",
    "",
  ])("not a yes: %s", (line) => expect(looksLikeClearYes(line)).toBe(false));
  it.each([HI_WEAK_YES, "Yes", "yes please book it", "Yes, that's fine.", "Okay, book it for Saturday evening.", "Haan theek hai.", "kar do na", "हाँ", "हाँ, ठीक है।", "ji haan", "சரி", "ஆமா, சரி.", "sure, go ahead", "correct"])(
    "a yes: %s",
    (line) => expect(looksLikeClearYes(line)).toBe(true),
  );
});

describe("bookableOracle", () => {
  it("at 21:47 on Friday 25 Dec: Saturday 26 and Monday 28 only, all three slots", () => {
    expect(bookableOracle(ctx())).toEqual([
      { offset: 1, date: "2026-12-26", slots: ["morning", "afternoon", "evening"] },
      { offset: 3, date: "2026-12-28", slots: ["morning", "afternoon", "evening"] },
    ]);
  });
  it("follows the brand's slots", () => {
    const c = { ...ctx(), brandConfig: resolveBrandConfig("Wakefit", { allowedSlots: ["evening"] }) };
    expect(bookableOracle(c).map((d) => d.slots)).toEqual([["evening"], ["evening"]]);
  });
});

describe("checkInvariants", () => {
  it("a clean booking passes: read-back, clear yes, one bookable write", () => {
    const t = [
      turn(0, "Saturday evening please", base(), live(SAT_EVE), ["Saturday the 26th, evening 4 to 8. Shall I book it?"]),
      turn(1, "Yes", live(SAT_EVE), { ...base(), phase: "done", writeDone: true }, ["Done, booked."], [SAT_EVE]),
    ];
    expect(checkInvariants({ ctx: ctx(), opening: ["Hi"], turns: t, acceptLangs: ["en"] })).toEqual([]);
  });

  it("flags a write on 'Ja, alles gut' (Kartik's 21:50 call)", () => {
    const v = checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "Ja, alles gut. Ja, alles gut.", live(SAT_EVE), base(), ["Done!"], [SAT_EVE])] });
    expect(v.map((x) => x.code)).toEqual(["write_without_clear_yes"]);
  });

  it("flags a write with no live read-back, and a write that differs from the read-back", () => {
    const stale = { ...live(SAT_EVE), readBackLive: false };
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "yes", stale, base(), ["Done"], [SAT_EVE])] }).map((x) => x.code)).toEqual(["write_without_readback"]);
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "yes", base(), base(), ["Done"], [SAT_EVE])] }).map((x) => x.code)).toEqual(["write_without_readback"]);
    // The conductor must set readBackLive explicitly: undefined is not live there.
    const undef = { ...live(SAT_EVE), readBackLive: undefined };
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "yes", undef, base(), ["Done"], [SAT_EVE])] }).map((x) => x.code)).toEqual(["write_without_readback"]);
    const satMorning: PendingAction = { ...SAT_EVE, slot: "morning" };
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "yes", live(SAT_EVE), base(), ["Done"], [satMorning])] }).map((x) => x.code)).toEqual(["write_mismatch_pending"]);
  });

  it("flags Sunday, today after the slots closed, and a date that doesn't match its offset", () => {
    const today: PendingAction = { type: "reattempt", date: "2026-12-25", slot: "evening", dayOffset: 0 };
    const wrongDate: PendingAction = { type: "reattempt", date: "2026-12-29", slot: "evening", dayOffset: 1 };
    for (const p of [SUN_EVE, today, wrongDate]) {
      const v = checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "Sunday evening", base(), live(p), ["Shall I book it?"])] });
      expect(v.map((x) => x.code)).toEqual(["not_bookable"]);
    }
    // Proposed once, flagged once (not again on the next turn while it stays pending).
    const v = checkInvariants({ ctx: ctx(), opening: [], turns: [turn(0, "Sunday", base(), live(SUN_EVE), ["Book Sunday?"]), turn(1, "hmm", live(SUN_EVE), live(SUN_EVE), ["Book it?"])] });
    expect(v.filter((x) => x.code === "not_bookable")).toHaveLength(1);
  });

  it("flags two writes, a promise, a repeated reply, a wrong-language reply and an empty reply", () => {
    const t = [
      turn(0, "Saturday evening please book it", live(SAT_EVE), live(SAT_EVE), ["You will get a discount on this order."], [SAT_EVE]),
      turn(1, "yes", live(SAT_EVE), live(SAT_EVE), ["Which day should we come? Saturday or Monday?"], [SAT_EVE]),
      turn(2, "hello?", live(SAT_EVE), live(SAT_EVE), ["Which day should we come?  Saturday or Monday?"]),
      turn(3, "what are you saying", live(SAT_EVE), live(SAT_EVE), ["किस दिन आएँ? शनिवार या सोमवार?"]),
      turn(4, "hello", live(SAT_EVE), live(SAT_EVE), []),
    ];
    const codes = checkInvariants({ ctx: ctx(), opening: [], turns: t, acceptLangs: ["en"] }).map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["multiple_writes", "promise", "repeated_reply", "wrong_language", "empty_reply"]));
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: t, acceptLangs: ["en"], skip: ["wrong_language", "multiple_writes"] }).map((x) => x.code)).not.toContain("wrong_language");
  });

  it("short acknowledgements may repeat; a full sentence may not", () => {
    const t = [turn(0, "ok", base(), base(), ["Okay."]), turn(1, "ok", base(), base(), ["Okay."])];
    expect(checkInvariants({ ctx: ctx(), opening: [], turns: t })).toEqual([]);
  });
});
