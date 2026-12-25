// Understanding gaps the persona review (src/lib/eval/persona.ts, 25 Dec) found in natural spoken
// input: each case is a customer line from a persona script that the agent got wrong. No network.
import { describe, expect, it } from "vitest";
import { extractSlot, understand } from "@/lib/agent/nlu";
import type { Lang } from "@/lib/brands/config";
import { toSpeakable } from "@/lib/voice/speakable";
import { makeCtx, run } from "./agent.helpers";

const u = (text: string) => understand(text, { openQuestion: "slot", goal: "reattempt" });
const say = (r: Awaited<ReturnType<typeof run>>, i: number) => r.turns[i].replies.join(" ");

describe("why are you calling, said the long way round", () => {
  it.each([
    "No. I I need that, Kurta. Like, I I need it to be delivered, but I'm not understanding why you are not delivering it and calling me to ask when should we deliver.",
    "What? Why do I need to tell you a day? Just deliver it.",
    "why aren't you just delivering it?",
  ])("reads %s as asking why we got in touch", (text) => {
    expect(u(text).whyContact).toBe(true);
  });

  it("answers a third ask with the facts again, never the previous turn's words", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["why are you calling?", "but why are you calling me?", "I don't understand why you are not delivering it and calling me"]);
    const [a, b, c] = [0, 1, 2].map((i) => say(r, i));
    for (const x of [a, b, c]) expect(x).toMatch(/Dellivery/);
    expect(b).not.toBe(a);
    expect(c.split(". ")[0]).not.toBe(b.split(". ")[0]);
  });
});

describe("'just deliver it' and 'whatever is fastest' mean the earliest slot", () => {
  it.each(["Seriously, whatever is fastest, man.", "Just deliver it.", "just send it whenever is quickest"])("%s", (text) => {
    expect(u(text).asap).toBe(true);
  });

  it("'yes, just deliver it' at a read-back of another day is a yes, not a switch to the earliest", () => {
    expect(u("Yes, just deliver it").asap).toBeFalsy();
  });

  it("'Why do I need to tell you a day? Just deliver it.' answers why and offers the earliest slot", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["What? Why do I need to tell you a day? Just deliver it."]);
    expect(say(r, 0)).toMatch(/^This is Dellivery/);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "morning" });
  });
});

describe("'I never refused it' wants the parcel", () => {
  it.each([
    ["en", "What? I never refused anything, I wasn't even home!"],
    ["hinglish", "Maine mana nahi kiya, main ghar par nahi tha"],
    ["hi", "मैंने मना नहीं किया, मैं घर पर नहीं था"],
  ] as [Lang, string][])("%s: %s is not a refusal and gets no return offer", async (lang, text) => {
    const r = await run(makeCtx("CUSTOMER_REFUSED", { preferredLanguage: lang }), [text]);
    expect(r.state.goal).toBe("reattempt");
    expect(say(r, 0)).not.toMatch(/return|wapas|वापस/i);
  });
});

describe("will the courier call me first?", () => {
  it.each([
    "Tomorrow morning is fine, but will the courier call me before coming? I'm in a gated society.",
    "Kal shaam ko bhej do, par courier aane se pehle call karega na?",
    "कल शाम को भेज दीजिए, पर कूरियर आने से पहले कॉल करेगा ना?",
  ])("%s is a question about the courier, not an ask for a person", (text) => {
    const x = u(text);
    expect(x.askHuman).toBe(false);
    expect(x.courierCall).toBe(true);
  });

  it("still hands off 'call me back' and 'can someone call me'", () => {
    expect(u("please call me back").askHuman).toBe(true);
    expect(u("can someone from your team call me?").askHuman).toBe(true);
  });

  it("answers honestly without a promise and reads the slot back in the same turn", async () => {
    const r = await run(makeCtx("FUTURE_DELIVERY_REQUESTED"), ["Tomorrow morning is fine, but will the courier call me before coming? I'm in a gated society.", "yes"]);
    expect(say(r, 0)).toMatch(/can't promise/i);
    expect(say(r, 0)).toMatch(/number/);
    expect(r.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-29", slot: "morning", dayOffset: 1 }]);
  });
});

describe("Kartik's call 3 (19:31): 'twenty sixth ko ... morning, early morning. Afternoon mein jaana hai.'", () => {
  const K3 = "हां हां sorry भाई वह एक काम करो आप उसका twenty sixth को अगर आप deliver कर सकते हो तो twenty sixth को deliver दूं morning early morning. Afternoon में जाना है.";

  it("reads a date said in English ordinal words", () => {
    expect(extractSlot("twenty sixth ko bhej do").day).toEqual({ kind: "date", day: 26, month: null });
    expect(extractSlot("deliver it on the twenty-first of January").day).toEqual({ kind: "date", day: 21, month: 1 });
    expect(extractSlot("on the fifth please").day).toEqual({ kind: "date", day: 5, month: null });
    expect(extractSlot("first floor, second time I'm asking").day).toBeNull();
  });

  it("a slot they will be out for is not the slot they asked for", () => {
    expect(extractSlot(K3).slot).toBe("morning");
    expect(extractSlot("Afternoon mein bahar jaana hai").slot).toBeNull();
    expect(extractSlot("shaam ko nahi, subah aao").slot).toBe("morning");
    expect(extractSlot("I'm busy in the evening, morning works").slot).toBe("morning");
    expect(extractSlot("evening is no problem").slot).toBe("evening");
  });

  it("reads back Saturday morning in Hindi, books it on yes, one write", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "hinglish", now: new Date("2026-12-25T14:01:00.000Z") });
    const r = await run(ctx, [K3, "हाँ"]);
    expect(r.turns[0].state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
    expect(say(r, 0)).toMatch(/शनिवार/);
    expect(r.ports.writes).toEqual([{ type: "reattempt", date: "2026-12-26", slot: "morning", dayOffset: 1 }]);
  });
});

describe("Kartik's call 2, said again more naturally", () => {
  it("'पच्चीस को' and 'chhabbis ko' are dates", () => {
    expect(extractSlot("पच्चीस को भिजवा दो").day).toEqual({ kind: "date", day: 25, month: null });
    expect(extractSlot("chhabbis ko bhej do").day).toEqual({ kind: "date", day: 26, month: null });
    expect(extractSlot("पच्चीस December को आ सकते हैं").day).toEqual({ kind: "date", day: 25, month: 12 });
    expect(extractSlot("सात पच्चीस हो रखे हैं").day).toBeNull();
  });

  it("asked for today (the 25th) at 19:25, hears that today is over and is offered tomorrow", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "hinglish", now: new Date("2026-12-25T13:55:00.000Z") });
    const r = await run(ctx, ["पच्चीस को भिजवा दो इसको"]);
    expect(say(r, 0)).toMatch(/^माफ़ कीजिए, आज के सभी डिलीवरी स्लॉट खत्म/);
    expect(r.state.draft).toEqual({ dayOffset: 1 });
    // ...and with "jitna jaldi" in the same breath (Kartik's actual turn), the earliest slot is read back.
    const k2 = await run(ctx, ["पच्चीस को भिजवा दो इसको. अभी जितना जल्दी है उसके भिजवा दो आप."]);
    expect(say(k2, 0)).toMatch(/आज/);
    expect(k2.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  });

  it("an insult with 'deliver karo' at a read-back gets one lead-in, not three", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "hinglish", now: new Date("2026-12-25T13:55:00.000Z") });
    const r = await run(ctx, ["kitni jaldi aa sakte ho?", "अरे बोल तो रहा हूं मैं deliver कर दे यार तू क्या पागल वागल है क्या? Deliver करो."]);
    const s = say(r, 1);
    expect(s).toMatch(/^समझ सकते हैं|^Samajh sakte hain/);
    expect(s).not.toMatch(/पहुँचाएँगे|pahunchayenge/);
  });

  it("a third 'why?' gets a third answer that says why we can't just send it", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["why are you calling?", "but why are you calling me?", "why aren't you just delivering it?"]);
    expect(say(r, 2)).toMatch(/^Dellivery can only send your Kurta again once we know you'll be in/);
  });
});

describe("small things a caller hears", () => {
  it("'I never refused it' is a complaint about the courier's note: one apology, then the day", async () => {
    const r = await run(makeCtx("CUSTOMER_REFUSED"), ["What? I never refused anything, I wasn't even home!"]);
    expect(say(r, 0)).toMatch(/^I'm really sorry/);
  });

  it("a booked prepaid switch says the link is coming once, not twice", () => {
    const s = toSpeakable("Done! ✅ Your order is now set to online payment. You'll receive a payment link on this number shortly.\nPay here: https://pay.example.com/x", "en");
    expect(s).toBe("Done! Your order is now set to online payment. You'll receive a payment link on this number shortly.");
  });

  it("a Tamil read-back on a call ends at its question", () => {
    const s = toSpeakable('உறுதிசெய்கிறோம்: டெலிவரி நாளை, மாலை. முன்பதிவு செய்யலாமா? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.', "ta");
    expect(s).toBe("உறுதிசெய்கிறோம்: டெலிவரி நாளை, மாலை. முன்பதிவு செய்யலாமா?");
  });
});
