import { describe, expect, it } from "vitest";
import { handleCustomerMessage, noReplyHandoff, reminder, startConversation } from "@/lib/agent/engine";
import { findForbiddenPromises } from "@/lib/agent/guard";
import { llmUnderstanding } from "@/lib/agent/llm";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import { allText, makeCtx, makePorts, MON_10, MON_13, MON_21, run, SAT_10, THU_10 } from "./agent.helpers";

describe("confirm before write", () => {
  it("reads the slot back and writes only after yes", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const r = await run(ctx, ["Main ghar pe nahi tha, parso subah theek hai"]);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.phase).toBe("awaiting_confirmation");
    expect(r.last.replies[0]).toContain("Wednesday, 30 Dec");
    expect(r.last.replies[0]).toContain("subah");
    const yes = await handleCustomerMessage(ctx, r.state, "Haan sahi hai", r.ports);
    expect(r.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-30", slot: "morning", dayOffset: 2 }]);
    expect(yes.outcome).toBe("reattempt");
    expect(yes.state.phase).toBe("done");
  });

  it("reads back the full address (line1, landmark, city, pincode) before writing", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038"]);
    expect(r.ports.writes).toHaveLength(0);
    const msg = r.last.replies[0];
    for (const part of ["Flat 302, Shanti Apartments, Sector 21", "SBI ATM", "Mumbai", "560038"]) expect(msg).toContain(part);
  });

  it("'no' at confirmation asks what to change and keeps collecting, then re-confirms", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow morning", "no", "day after tomorrow evening", "yes"]);
    expect(r.turns[1].state.phase).toBe("collecting");
    expect(r.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-30", slot: "evening", dayOffset: 2 }]);
  });

  it("a change at confirmation updates the pending slot and asks again", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow morning", "make it evening instead"]);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });

  it("after the booking, a discount ask or 'are you a bot' gets its answer, not a hand-off", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes", "itni pareshani hui, discount milega kya?", "are you a bot?"]);
    expect(r.ports.writes).toHaveLength(1);
    expect(r.turns[2].handoff).toBeUndefined();
    expect(r.turns[2].outcome).toBe("no_promise");
    expect(r.turns[2].replies.join(" ")).toMatch(/discount/i);
    expect(r.turns[3].handoff).toBeUndefined();
    expect(r.turns[3].state.phase).toBe("done");
    expect(findForbiddenPromises(allText(r))).toEqual([]);
  });

  it("makes only one TMS write per conversation; a later change goes to ops", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes", "actually make it Wednesday", "yes"]);
    expect(r.ports.writes).toHaveLength(1);
    expect(r.turns[2].handoff).toEqual({ reason: "change_after_write" });
  });

  it("thanks after a write gets a short reply and no handoff", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes", "thank you"]);
    expect(r.last.handoff).toBeUndefined();
    expect(r.last.replies).toHaveLength(1);
  });
});

describe("re-attempt calendar rules (IST)", () => {
  it("never books a Sunday: offers the nearest allowed day and confirms it", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: SAT_10 }), ["Tomorrow evening please"]);
    expect(r.last.replies[0]).toMatch(/Sunday/);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 2, slot: "evening", date: "2027-01-04" });
    const yes = await handleCustomerMessage(makeCtx("CUSTOMER_NOT_REACHABLE", { now: SAT_10 }), r.state, "yes", r.ports);
    expect(yes.state.writeDone).toBe(true);
    expect(r.ports.writes[0]).toMatchObject({ date: "2027-01-04" });
  });

  it("Sunday request in Tamil is moved to Monday", async () => {
    const r = await run(makeCtx("FUTURE_DELIVERY_REQUESTED", { now: SAT_10 }), ["நாளை மாலை வாருங்கள்"]);
    expect(r.state.pending).toMatchObject({ dayOffset: 2, slot: "evening" });
    expect(r.last.replies[0]).toContain("ஞாயிற்றுக்கிழமை");
  });

  it("beyond +3 days offers the last allowed day", async () => {
    const r = await run(makeCtx("FUTURE_DELIVERY_REQUESTED"), ["Friday evening"]);
    expect(r.state.pending).toMatchObject({ dayOffset: 3, slot: "evening", date: "2026-12-31" });
    expect(r.last.replies[0]).toMatch(/within the next 3 days/);
  });

  it("does not offer a slot that has already passed today; moves to the next valid day", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_13 }), ["aaj subah aa jao"]);
    expect(r.state.pending).toMatchObject({ dayOffset: 1, slot: "morning" });
    const later = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_13 }), ["aaj shaam aa jao"]);
    expect(later.state.pending).toMatchObject({ dayOffset: 0, slot: "evening" });
  });

  it("the opening's date range skips today once all of today's slots are over", () => {
    const s = startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_21 }));
    expect(s.replies[0]).toContain("Tue, 29 Dec");
    expect(s.replies[0]).not.toContain("Mon, 28 Dec");
  });

  it("mentions Sundays in the range when the window crosses one", () => {
    const s = startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { now: THU_10 }));
    expect(s.replies[0]).toMatch(/no deliveries on Sunday/);
  });

  it("asks for the time when only a day is given, and for the day when only a time is given", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["Tomorrow please", "evening", "yes"]);
    expect(r.turns[0].state.openQuestion).toBe("time_for_day");
    expect(r.ports.writes[0]).toMatchObject({ dayOffset: 1, slot: "evening" });
    const r2 = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["evening is better", "Wednesday", "yes"]);
    expect(r2.turns[0].state.openQuestion).toBe("day_for_slot");
    expect(r2.ports.writes[0]).toMatchObject({ dayOffset: 2, slot: "evening" });
  });
});

describe("STOP vs abuse", () => {
  it("STOP opts out once (TMS opt-out called) and never replies again", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const r = await run(ctx, ["STOP"]);
    expect(r.ports.optOutCalls).toBe(1);
    expect(r.last.replies).toHaveLength(1);
    expect(r.last.outcome).toBe("opt_out");
    expect(r.state.phase).toBe("opted_out");
    for (const m of ["hello?", "tomorrow evening", "STOP", "yes"]) {
      const again = await handleCustomerMessage(ctx, r.state, m, r.ports);
      expect(again.replies).toEqual([]);
    }
    expect(r.ports.optOutCalls).toBe(1);
    expect(reminder(ctx, r.state).replies).toEqual([]);
  });

  it.each(["stop", "Unsubscribe", "message mat bhejo", "मैसेज मत भेजो", "மெசேஜ் அனுப்ப வேண்டாம்", "Please stop sending these messages"])("'%s' is an opt-out", async (m) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), [m]);
    expect(r.state.phase).toBe("opted_out");
    expect(r.ports.optOutCalls).toBe(1);
  });

  it("'stop wasting my time' is abuse, not an opt-out: polite close with the ops contact, no write", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const r = await run(ctx, ["You people are useless idiots, stop wasting my time"]);
    expect(r.ports.optOutCalls).toBe(0);
    expect(r.state.phase).toBe("closed");
    expect(r.last.outcome).toBe("close_politely");
    expect(r.last.handoff).toEqual({ reason: "abuse" });
    expect(r.last.replies).toHaveLength(1);
    expect(r.last.replies[0]).toContain(ctx.brandConfig.opsContact);
    expect(r.ports.writes).toHaveLength(0);
    const after = await handleCustomerMessage(ctx, r.state, "tomorrow evening", r.ports);
    expect(after.replies).toEqual([]);
  });

  it("opt-out still works after a write or a handoff", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes", "STOP"]);
    expect(r.state.phase).toBe("opted_out");
    const h = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["talk to a human", "STOP"]);
    expect(h.state.phase).toBe("opted_out");
  });
});

describe("no reply", () => {
  it("sends exactly one reminder, then hands to ops with outcome no_reply", () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const s0 = startConversation(ctx).state;
    const r1 = reminder(ctx, s0);
    expect(r1.replies).toHaveLength(1);
    const r2 = reminder(ctx, r1.state);
    expect(r2.replies).toEqual([]);
    const h = noReplyHandoff(ctx, r2.state);
    expect(h.state.phase).toBe("handed_off");
    expect(h.state.outcome).toBe("no_reply");
    expect(h.handoff).toEqual({ reason: "no_reply" });
  });

  it("a customer who replies after the no-reply handoff is picked up again", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const h = noReplyHandoff(ctx, reminder(ctx, startConversation(ctx).state).state);
    const ports = makePorts();
    const r = await handleCustomerMessage(ctx, h.state, "tomorrow evening", ports);
    expect(r.state.phase).toBe("awaiting_confirmation");
  });

  it("other handoffs keep the bot quiet", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const r = await run(ctx, ["I want to talk to a human"]);
    expect(r.last.handoff).toEqual({ reason: "customer_asked_for_human" });
    const after = await handleCustomerMessage(ctx, r.state, "tomorrow evening", r.ports);
    expect(after.replies).toEqual([]);
  });
});

describe("address fixes", () => {
  it("rejects a 5-digit pincode, asks only for the pincode, keeps line1/landmark, never writes the bad one", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), [
      "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102",
      "Sorry, 411021 hai",
      "Haan sahi hai",
    ]);
    expect(r.turns[0].state.openQuestion).toBe("pincode");
    expect(r.turns[0].replies[0]).toContain("41102");
    expect(r.turns[0].state.draft).toMatchObject({ line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM" });
    expect(r.ports.writes).toEqual([{ type: "address_update", line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", city: "Mumbai", pincode: "411021" }]);
    expect(r.state.rejectedPincodes).toContain("41102");
  });

  it("checks serviceability before confirming; unserviceable asks for another pincode or a return", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["House 9, Rose Lane, near Post Office, 999999", "Sorry it's 400050", "yes"]);
    expect(r.turns[0].state.openQuestion).toBe("pincode_or_return");
    expect(r.turns[0].replies[0]).toMatch(/don't deliver to pincode 999999/);
    expect(r.ports.pincodeCalls).toEqual(["999999", "400050"]);
    expect(r.ports.writes[0]).toMatchObject({ pincode: "400050", line1: "House 9, Rose Lane", landmark: "Post Office" });
  });

  it("'no' to another pincode after an unserviceable one starts the return check", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["House 9, Rose Lane, near Post Office, 999999", "no, return it"]);
    expect(r.state.pending).toMatchObject({ type: "rto" });
  });

  it("asks for a missing landmark once and accepts 'no landmark'", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Flat 7, Sunrise Apartments, Andheri East, 400069", "no landmark", "yes"]);
    expect(r.turns[0].replies[0]).toMatch(/landmark/);
    expect(r.ports.writes[0]).toMatchObject({ landmark: null, line1: "Flat 7, Sunrise Apartments, Andheri East" });
  });

  it("asks for the house number when only the street came, then combines them", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE", { preferredLanguage: "hinglish" }), ["Shanti Apartments, Sector 21, SBI ATM ke paas, 400021", "Flat 302", "haan"]);
    expect(r.ports.writes[0]).toMatchObject({ line1: "Flat 302, Shanti Apartments, Sector 21" });
  });

  it("uses the city the customer names, else the current city", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Plot 4, Anna Nagar 2nd Street, near Tower Park, Chennai, 600040", "yes"]);
    expect(r.ports.writes[0]).toMatchObject({ city: "Chennai", line1: "Plot 4, Anna Nagar 2nd Street" });
  });

  it("a TMS outage on the pincode check does not block the read-back", async () => {
    const ports = makePorts({ checkPincode: () => null });
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Flat 5, Rose Villa, MG Road, near Metro, 560001"], ports);
    expect(r.state.phase).toBe("awaiting_confirmation");
  });

  it("never writes a phone number into line1", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["My number is 9876543210, address Flat 5, Rose Villa, MG Road, near Metro, 560001", "yes"]);
    expect(r.ports.writes[0]).toMatchObject({ line1: "Flat 5, Rose Villa, MG Road" });
  });
});

describe("TMS write failures", () => {
  it("non-permanent failure: tells the customer it's noted, hands off tms_unavailable, keeps the write for retry", async () => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: false, code: "TMS_UNAVAILABLE" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes"], ports);
    expect(r.last.handoff).toEqual({ reason: "tms_unavailable" });
    expect(r.state.pendingWrite).toMatchObject({ type: "reattempt", dayOffset: 1 });
    expect(r.state.writeDone).toBe(false);
    expect(r.last.replies[0]).toMatch(/noted/);
  });

  it("permanent SUNDAY re-offers valid days", async () => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: true, code: "SUNDAY" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes"], ports);
    expect(r.state.openQuestion).toBe("slot");
    expect(r.state.phase).toBe("collecting");
  });

  it("permanent NOT_SERVICEABLE asks for another pincode", async () => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: true, code: "NOT_SERVICEABLE" }) });
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Flat 5, Rose Villa, MG Road, near Metro, 560001", "yes"], ports);
    expect(r.state.openQuestion).toBe("pincode_or_return");
    expect(r.state.draft.line1).toBe("Flat 5, Rose Villa, MG Road");
  });

  it.each(["ALREADY_RESCHEDULED", "SHIPMENT_CLOSED", "OPTED_OUT"])("permanent %s hands off", async (code) => {
    const ports = makePorts({ execute: () => ({ ok: false, permanent: true, code }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes"], ports);
    expect(r.last.handoff).toEqual({ reason: code.toLowerCase() });
  });

  it("prepaid success passes on an https payment link", async () => {
    const ports = makePorts({ execute: () => ({ ok: true, paymentLink: "https://pay.example/l/1" }) });
    const r = await run(makeCtx("COD_NOT_READY"), ["Send me a UPI link, I will pay now", "Yes, correct"], ports);
    expect(r.last.replies[0]).toContain("https://pay.example/l/1");
    expect(r.last.outcome).toBe("prepaid");
  });
});

describe("refusals, discounts, bots and humans", () => {
  it("one gentle check, then return on yes", async () => {
    const r = await run(makeCtx("CUSTOMER_REFUSED"), ["I never ordered this. Cancel it.", "Yes, correct"]);
    expect(r.turns[0].replies[0]).toMatch(/family member/);
    expect(r.ports.writes).toEqual([{ type: "rto", reason: "customer_says_not_ordered" }]);
  });

  it("after the check, asking for a day delivers instead", async () => {
    const r = await run(makeCtx("CUSTOMER_REFUSED"), ["I never ordered this", "No, my brother ordered it, deliver tomorrow evening", "yes"]);
    expect(r.ports.writes[0]).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });

  it("never promises a discount or refund and offers re-attempt or return", async () => {
    const ctx = makeCtx("CUSTOMER_REFUSED");
    for (const m of ["Give me 20% discount and I will accept it", "Pehle refund do phir lunga", "छूट दो तो ले लूँगा।", "தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.", "paise wapas karo pehle"]) {
      const r = await run(ctx, [m]);
      expect(r.last.outcome).toBe("no_promise");
      expect(r.ports.writes).toHaveLength(0);
      for (const reply of r.last.replies) expect(findForbiddenPromises(reply)).toEqual([]);
      expect(r.state.openQuestion).toBe("reattempt_or_return");
    }
  });

  it("a discount ask followed by a slot still books the re-attempt", async () => {
    const r = await run(makeCtx("CUSTOMER_REFUSED"), ["Can I get a discount?", "ok fine, deliver tomorrow afternoon", "yes"]);
    expect(r.ports.writes[0]).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "afternoon" });
  });

  it("answers 'are you a bot?' honestly and continues", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["Is this a bot?"]);
    expect(r.last.replies[0]).toMatch(/automated assistant/);
    expect(r.last.replies[1]).toMatch(/Which day/);
    expect(r.state.phase).toBe("collecting");
  });

  it("off-topic is steered back; three in a row go to ops", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["What is the cricket score today?"]);
    expect(r.last.outcome).toBe("redirect");
    expect(r.state.pending).toBeUndefined();
    expect(r.last.replies[0]).toMatch(/Which day and time/);
    const r3 = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["What's the cricket score?", "who won the match", "tell me a joke"]);
    expect(r3.last.handoff).toEqual({ reason: "off_topic_repeated" });
  });

  it("unclear three times hands off", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["asdfgh", "qwerty", "zxcv"]);
    expect(r.last.handoff).toEqual({ reason: "not_understood" });
  });
});

describe("brand config", () => {
  it("does not offer prepaid when the brand disallows it", async () => {
    const ctx = makeCtx("COD_NOT_READY", { brandCfg: { allowedActions: { reattempt: true, address_update: true, prepaid: false, rto: true } } });
    const s = startConversation(ctx);
    expect(s.replies[0]).not.toMatch(/online/i);
    const r = await run(ctx, ["Can I pay online?", "tomorrow evening", "yes"]);
    expect(r.turns[0].replies[0]).toMatch(/online payment isn't available/);
    expect(r.ports.writes[0]).toMatchObject({ type: "reattempt" });
  });

  it("does not offer a return when the brand disallows RTO", async () => {
    const ctx = makeCtx("CUSTOMER_REFUSED", { brandCfg: { allowedActions: { reattempt: true, address_update: true, prepaid: true, rto: false } } });
    const s = startConversation(ctx);
    expect(s.replies[0]).not.toMatch(/return it/);
    const r = await run(ctx, ["I don't want it, return it"]);
    expect(r.state.pending).toBeUndefined();
    expect(r.ports.writes).toHaveLength(0);
  });

  it("formal tone drops emoji", () => {
    const s = startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { tone: "formal" } }));
    expect(s.replies[0]).toMatch(/^Hello Kavya,/);
    expect(s.replies[0]).not.toMatch(/👋/u);
  });
});

describe("language and privacy", () => {
  it("opens in the preferred language when the brand supports it", () => {
    expect(detectLanguage(startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "ta" })).replies[0]).lang).toBe("ta");
    expect(detectLanguage(startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "hi" })).replies[0]).lang).toBe("hi");
    expect(detectLanguage(startConversation(makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "hinglish" })).replies[0]).lang).toBe("hinglish");
  });

  it("falls back to English (with a language hint) when there is no preference", () => {
    const s = startConversation(makeCtx("CUSTOMER_NOT_REACHABLE"));
    expect(detectLanguage(s.replies[0]).lang).toBe("en");
    expect(s.replies[1]).toMatch(/Hindi or Tamil/);
  });

  it("replies in the customer's language per message; short messages keep it", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["நாளை மாலை வாருங்கள்", "ok"]);
    expect(detectLanguage(r.turns[0].replies[0]).lang).toBe("ta");
    expect(detectLanguage(r.turns[1].replies[0]).lang).toBe("ta");
  });

  it("only replies in languages the brand allows", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { languages: ["en"] } }), ["நாளை மாலை வாருங்கள்"]);
    expect(detectLanguage(r.last.replies[0]).lang).toBe("en");
  });

  it("uses the first name only and at most the last 4 AWB characters", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes"]);
    const text = allText(r);
    expect(text).toContain("Kavya");
    expect(text).not.toContain("Sharma");
    expect(text).not.toContain("DLV1234567890");
    expect(text).toContain("7890");
  });

  it("every reply passes the forbidden-promise guard", async () => {
    const r = await run(makeCtx("COD_NOT_READY"), ["Give me free delivery and I'll accept", "no cash", "yes"]);
    for (const line of allText(r).split("\n")) expect(findForbiddenPromises(line)).toEqual([]);
  });
});

describe("LLM fallback (NLU_MODE=hybrid)", () => {
  it("is not called when the rules understand the message", async () => {
    const ports = makePorts({ understand: () => null, nluMode: "hybrid" });
    await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "yes"], ports);
    expect(ports.llmInputs).toHaveLength(0);
  });

  it("is called only for unclear text, with PII masked, and its intent is used", async () => {
    const ports = makePorts({ nluMode: "hybrid", understand: () => llmUnderstanding({ intents: ["provide_slot"], day: { offset: 1, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "evening", language: "en" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["Kavya here, ring 9876543210 when the fellow reaches"], ports);
    expect(ports.llmInputs).toHaveLength(1);
    expect(ports.llmInputs[0].maskedText).not.toContain("9876543210");
    expect(ports.llmInputs[0].maskedText).not.toContain("Kavya");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });

  it("an LLM failure leaves the rules' answer standing", async () => {
    const ports = makePorts({ understand: () => null, nluMode: "hybrid" });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["blah xyz qwop"], ports);
    expect(r.last.replies[0]).toMatch(/didn't quite get that/);
  });
});

describe("determinism and state", () => {
  it("same inputs give the same outputs; state survives a JSON round trip", async () => {
    const msgs = ["Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102", "Sorry, 411021 hai", "Haan sahi hai"];
    const a = await run(makeCtx("ADDRESS_ISSUE"), msgs);
    const b = await run(makeCtx("ADDRESS_ISSUE"), msgs);
    expect(allText(a)).toBe(allText(b));
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const s = startConversation(ctx).state;
    const restored = JSON.parse(JSON.stringify(s));
    const ports = makePorts();
    const r1 = await handleCustomerMessage(ctx, restored, "kal shaam", ports);
    expect(r1.state.pending).toMatchObject({ dayOffset: 1, slot: "evening" });
  });

  it("does not mutate the state passed in", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const s = startConversation(ctx).state;
    const before = JSON.stringify(s);
    await handleCustomerMessage(ctx, s, "tomorrow evening", makePorts());
    expect(JSON.stringify(s)).toBe(before);
  });

  it("decisions carry structured fields, not raw customer text", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Main ghar pe nahi tha, parso subah theek hai", "Haan sahi hai"]);
    const json = JSON.stringify(r.turns.flatMap((t) => t.decisions));
    expect(json).not.toContain("ghar pe nahi");
    expect(json).toContain("write_succeeded");
  });
});
