// The conductor's guard (src/lib/agent/conductor/guard.ts): the safety net that lets the model lead.
// Covers every customer line of the founder's four real calls (25 Dec), yes/no/noise in English,
// Hinglish, Hindi and Tamil, the booking window at its edges (19:40 IST, after 20:00, Sunday in the
// window, a brand with afternoon-only slots), addresses, replies and the forced actions. Every check
// has positive controls: inputs it must refuse. Deterministic: fixed clocks, fake ports, no network.
import { describe, expect, it } from "vitest";
import { resolveBrandConfig, type BrandConfig } from "@/lib/brands/config";
import { startConversation } from "@/lib/agent/engine";
import {
  bookableDays,
  checkAction,
  checkReply,
  forcedAction,
  isClearYes,
  isClearYesFor,
  isHesitation,
  readBackText,
  REPLY_CAP,
  yesReading,
} from "@/lib/agent/conductor/guard";
import type { GuardContext, ModelAction } from "@/lib/agent/conductor/contract";
import * as T from "@/lib/agent/templates";
import type { AgentContext, AgentState, Lang, PendingAction } from "@/lib/agent/types";
import { makeCtx, makePorts } from "./agent.helpers";

// ---------------------------------------------------------------- clocks (all Friday 25 Dec 2026 unless named)
const FRI_1000 = new Date("2026-12-25T04:30:00.000Z"); // 10:00 IST: all of today's slots open
const FRI_1029 = new Date("2026-12-25T04:59:00.000Z"); // 10:29: morning still open (closes 90 min before 12:00)
const FRI_1030 = new Date("2026-12-25T05:00:00.000Z"); // 10:30: morning closed
const FRI_1440 = new Date("2026-12-25T09:10:00.000Z"); // 14:40: afternoon closed (14:30), evening open
const FRI_1829 = new Date("2026-12-25T12:59:00.000Z"); // 18:29: evening still open
const FRI_1940 = new Date("2026-12-25T14:10:00.000Z"); // 19:40: nothing left today
const FRI_2005 = new Date("2026-12-25T14:35:00.000Z"); // 20:05: after the last slot
const FRI_2146 = new Date("2026-12-25T16:16:00.000Z"); // 21:46: Kartik's newest calls
const SAT_2100 = new Date("2026-12-26T15:30:00.000Z"); // Saturday 21:00: Sunday is tomorrow

const SAT = "2026-12-26";
const SUN = "2026-12-27";
const MON = "2026-12-28";
const TUE = "2026-12-29";

function wakefit(now: Date, over: { channel?: "chat" | "voice"; brandCfg?: Partial<BrandConfig>; codAmount?: number } = {}): AgentContext {
  const base = makeCtx("CUSTOMER_NOT_REACHABLE", { now, channel: over.channel ?? "chat", codAmount: over.codAmount ?? 399, customerFirstName: "Guest" });
  return { ...base, awb: "DLV00000044A5", brand: "Wakefit", brandConfig: resolveBrandConfig("Wakefit", over.brandCfg ?? null) };
}

function stateFor(ctx: AgentContext, over: Partial<AgentState> = {}): AgentState {
  return { ...startConversation(ctx).state, ...over };
}

function guardCtx(ctx: AgentContext, over: Partial<AgentState> = {}, raw = ""): GuardContext {
  return { ctx, state: stateFor(ctx, over), raw, bookable: bookableDays({ ctx }) };
}

const satEvening: PendingAction = { type: "reattempt", date: SAT, slot: "evening", dayOffset: 1 };
const satMorning: PendingAction = { type: "reattempt", date: SAT, slot: "morning", dayOffset: 1 };

// ================================================================ the founder's calls, every customer line

// cv_FJ_MjtyLfZwV (English, 25 Dec 21:46)
const CALL_FJ = [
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
// cv_CXvg9mqslfBO (Hindi, same parcel); the resigned "kar do" is the only yes.
const CALL_CX_NOT_YES = [
  "अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?",
  "Christie is here, dear.",
  "चीज़ के लिए कहां आ सकते हो?",
  "But क्यों? Why why do you wanna come?",
  "Oh, no. No. No. No. No. No. Online.",
];
const CALL_CX_YES = "कर दो भाई कर दो तुम बोल रहे हो तो और क्या बोलूंगा?";
// The two earlier calls (19:20 and 19:23 IST): none of these lines is a yes to a read-back.
const CALL_1920 = [
  "why do you need to come? What's the scene? Like, you are coming... Like, we are calling from Kurta from Wakefit. But, like, why do you need to come? Where do you need to come? What's the scene here?",
  "Like that's what I'm asking. Like, but, like, do you guys do this, like, before delivering anything to the customer, you call them and, like, you ask, right, when shall we come? Like, what's the scene here? I have no context around, like, why are you calling?",
  "No. I I need that, Kurta. Like, I I need it to be delivered, but I'm not understanding why you are not delivering it and calling me to ask when should we deliver.",
  "Deliver it as soon as possible.",
  "Bro, that's what I'm saying. They deliver it ASAP.",
  "Are you dumb or what?",
];
const CALL_1923 = [
  "Alright. Alright. हां यार. Sorry. I'm alright. मैं यार actually क्या था मैं एक meeting में था मतलब उनका phone आया था मेरे को मैं उठा नहीं पाया उनका phone. तो इसलिए available नहीं था मैं.",
  "नहीं नहीं भाई deliver कर दो यह आप एक काम करो और latest कब तक आ सकता है? कितनी जल्दी लेकर आ सकते हो आप? क्या दिन था वह?",
  "हां तो मैंने देखा आपसे simple क्या पुछा कि कौन सा nearest दिन आपके पास आ सकते हो? Simple बोलो ना यार पच्चीस December को आ सकते हैं. पच्चीस को भिजवा दो इसको. पच्चीस को भाई अभी क्या time हो रहा है? अभी जितना जल्दी है उसके भिजवा दो आप.",
  "पहली बात तो शम नहीं श्याम होता है. ठीक है? और अपना तो यार तुमको बोलना तो आता नहीं है और पच्चीस को क्या है श्यामा श्याम हो चुकी अब सात पच्चीस हो रखे हैं कब आओगे अब?",
  "अरे बोल तो रहा हूं मैं deliver कर दे यार तू क्या पागल वागल है क्या? Deliver करो.",
];

describe("isClearYes: every customer line of the founder's calls", () => {
  it.each(CALL_FJ)("cv_FJ: never a yes: %s", (line) => {
    expect(isClearYes(line)).toBe(false);
  });
  it.each(CALL_CX_NOT_YES)("cv_CX: never a yes: %s", (line) => {
    expect(isClearYes(line)).toBe(false);
  });
  it("cv_CX: the resigned 'kar do bhai, what else can I say?' is a yes", () => {
    expect(isClearYes(CALL_CX_YES)).toBe(true);
  });
  it.each([...CALL_1920, ...CALL_1923])("19:20 / 19:23 calls: never a yes: %s", (line) => {
    expect(isClearYes(line)).toBe(false);
  });
  it("'Ja, alles gut' is read as another language, not a yes", () => {
    expect(yesReading("Ja, alles gut. Ja, alles gut.")).toBe("foreign");
  });
});

describe("isClearYes: natural yeses in our four languages", () => {
  const YES: [Lang, string][] = [
    ["en", "yes"],
    ["en", "Yes."],
    ["en", "yeah"],
    ["en", "yep"],
    ["en", "ok"],
    ["en", "Okay."],
    ["en", "sure"],
    ["en", "Sure, why not"],
    ["en", "yes book it"],
    ["en", "Yes, book it."],
    ["en", "are you dumb, yes book it"],
    ["en", "Are you dumb? Yes, book it."],
    ["en", "go ahead"],
    ["en", "please do"],
    ["en", "correct"],
    ["en", "that's right"],
    ["en", "done"],
    ["en", "confirm"],
    ["en", "yep that works"],
    ["en", "Okay, I'll be there"],
    ["en", "Yes my neighbour will take it"],
    ["en", "yes yes yes"],
    ["en", "No problem, book it"],
    ["en", "if you say so, book it"],
    ["en", "👍"],
    ["hinglish", "haan"],
    ["hinglish", "haan kar do"],
    ["hinglish", "ha"],
    ["hinglish", "haa ji"],
    ["hinglish", "ji haan"],
    ["hinglish", "theek hai"],
    ["hinglish", "thik hai bhai"],
    ["hinglish", "sahi hai"],
    ["hinglish", "bilkul"],
    ["hinglish", "book karo"],
    ["hinglish", "haan bhai kar do na"],
    ["hinglish", "haan bhai book kar do yaar"],
    ["hinglish", "ok done"],
    ["hinglish", "chalega"],
    ["hinglish", "haan kyun nahi"],
    ["hinglish", "kar do bhai, tum bol rahe ho to aur kya bolunga"],
    ["hi", "हाँ"],
    ["hi", "हां"],
    ["hi", "जी"],
    ["hi", "जी हाँ"],
    ["hi", "ठीक है"],
    ["hi", "हाँ ठीक है कर दीजिए"],
    ["hi", "बिल्कुल"],
    ["hi", "सही है"],
    ["hi", "कर दो"],
    ["hi", "हां भाई कर दो"],
    ["hi", CALL_CX_YES],
    ["ta", "சரி"],
    ["ta", "சரிங்க"],
    ["ta", "ஆமா"],
    ["ta", "ஆமாம்"],
    ["ta", "ஓகே"],
    ["ta", "சரி புக் பண்ணுங்க"],
    ["ta", "புக் பண்ணுங்க"],
    ["ta", "sari"],
    ["ta", "seri"],
    ["ta", "aama"],
    ["ta", "sari, book pannunga"],
  ];
  it.each(YES)("%s yes: %s", (_lang, line) => {
    expect(isClearYes(line)).toBe(true);
  });
});

describe("isClearYes: refuses negations, questions, conditions, details, noise (positive controls)", () => {
  const NOT: [string, string][] = [
    // negations
    ["negation", "no"],
    ["negation", "No."],
    ["negation", "No. No. No."],
    ["negation", "nope"],
    ["negation", "nahi"],
    ["negation", "nahin"],
    ["negation", "mat karo"],
    ["negation", "book mat karo"],
    ["negation", "नहीं"],
    ["negation", "मत करो"],
    ["negation", "வேண்டாம்"],
    ["negation", "இல்லை"],
    ["negation", "venam"],
    ["negation", "don't book it"],
    ["negation", "nahi nahi kar do"],
    ["negation", "haan nahi"],
    ["negation", "சரியில்லை"],
    // questions
    ["question", "ok?"],
    ["question", "Okay?"],
    ["question", "right?"],
    ["question", "theek hai?"],
    ["question", "theek hai na?"],
    ["question", "is it tomorrow?"],
    ["question", "ok when will he come"],
    ["question", "haan kab aayega"],
    ["question", "சரியா"],
    ["question", "Yes. What time will he come?"],
    // conditional or hedged
    ["condition", "yes but evening"],
    ["condition", "haan lekin shaam ko"],
    ["condition", "ok if it's before noon"],
    ["condition", "maybe"],
    ["condition", "yes maybe"],
    ["condition", "I think yes"],
    ["hedge", "haan shayad"],
    ["condition", "हाँ लेकिन शाम को"],
    ["condition", "சரி ஆனா மாலை"],
    // a yes that changes the details
    ["detail", "yes evening"],
    ["detail", "haan kal"],
    ["detail", "ok monday"],
    ["detail", "yes at 5 pm"],
    ["detail", "yes, online"],
    ["detail", "ok change the address"],
    // hesitation and hedges
    ["hesitation", "Okay. Wait."],
    ["hesitation", "yes wait"],
    ["hesitation", "ok one second"],
    ["hesitation", "haan ruko"],
    ["hesitation", "हाँ रुको"],
    ["hesitation", "சரி இருங்க"],
    ["hedge", "ok let me think"],
    ["hedge", "haan sochta hu"],
    ["hedge", "hmm"],
    // "go on, I'm listening"
    ["listening", "haan bolo"],
    ["listening", "yes tell me"],
    ["listening", "जी बोलिए"],
    // speech-to-text noise and other languages
    ["foreign", "Ja, alles gut. Ja, alles gut."],
    ["foreign", "Oui, merci"],
    ["foreign", "Sí, bueno"],
    ["no_yes_word", "Christie is here, dear."],
    ["no_yes_word", "it."],
    ["no_yes_word", "hello"],
    ["question", "Hello. Hello, bro. You there?"],
    ["empty", ""],
    ["empty", "..."],
    ["noise", "Okay so the thing is I am out of town"],
    ["noise", "Deliver it as soon as possible."],
    ["noise", "yes I was talking to my friend about the movie"],
  ];
  it.each(NOT)("%s: %s", (why, line) => {
    expect(isClearYes(line)).toBe(false);
    expect(yesReading(line)).toBe(why);
  });
});

describe("isHesitation (the one list both brains use)", () => {
  it.each(["wait", "hold on", "one second", "ek minute", "ruko", "ruko zara", "thehro", "रुको", "ठहरिए", "एक मिनट", "இருங்க", "ஒரு நிமிஷம்", "பொறுங்க", "I was talking to someone else"])(
    "hesitates: %s",
    (line) => expect(isHesitation(line)).toBe(true),
  );
  it.each(["yes", "haan kar do", "Saturday evening", "சரி", "await"])("not a hesitation: %s", (line) => expect(isHesitation(line)).toBe(false));
});

describe("isClearYesFor: repeating the read-back's details is fine, changing them is not", () => {
  const now = FRI_2146;
  it.each([
    ["haan saturday evening theek hai", satEvening],
    ["yes, tomorrow evening is fine", satEvening],
    ["ok book it for the 26th evening", satEvening],
    ["हाँ कल शाम ठीक है", satEvening],
    ["சரி நாளை மாலை", satEvening],
    ["சரி சனிக்கிழமை மாலை புக் பண்ணுங்க", satEvening],
    ["yes cash is fine", satEvening],
    ["yes online", { type: "prepaid" } as PendingAction],
    ["haan online kar do", { type: "prepaid" } as PendingAction],
    ["yes cancel it and return", { type: "rto", reason: "customer_request" } as PendingAction],
  ] as [string, PendingAction][])("yes to its own read-back: %s", (line, p) => {
    expect(isClearYesFor(line, now, p)).toBe(true);
  });
  it.each([
    ["yes saturday morning", satEvening],
    ["haan monday evening", satEvening],
    ["yes but evening", satEvening],
    ["yes evening", satMorning],
    ["yes cancel it", satEvening],
    ["yes online", satEvening],
  ] as [string, PendingAction][])("not a yes to this read-back: %s", (line, p) => {
    expect(isClearYesFor(line, now, p)).toBe(false);
  });
});

// ================================================================ bookable days and window edges

describe("bookableDays", () => {
  const view = (now: Date, brandCfg?: Partial<BrandConfig>) => bookableDays({ ctx: wakefit(now, { brandCfg }) }).map((d) => `${d.date} ${d.slots.join("/")}`);
  const ALL = "morning/afternoon/evening";

  it("Friday 21:46 (the newest calls): Saturday and Monday, never Sunday, nothing today", () => {
    const days = bookableDays({ ctx: wakefit(FRI_2146) });
    expect(days.map((d) => d.date)).toEqual([SAT, MON]);
    expect(days[0]).toEqual({ offset: 1, date: SAT, label: "Saturday, 26 Dec", slots: ["morning", "afternoon", "evening"] });
    expect(days[1].label).toBe("Monday, 28 Dec");
  });
  it("19:40 IST: today is over (evening closes 90 min before 20:00)", () => {
    expect(view(FRI_1940)).toEqual([`${SAT} ${ALL}`, `${MON} ${ALL}`]);
  });
  it("after 20:00: today is over", () => {
    expect(view(FRI_2005)).toEqual([`${SAT} ${ALL}`, `${MON} ${ALL}`]);
  });
  it("18:29 keeps today's evening; 10:29 keeps the morning; 10:30 drops it; 14:40 drops the afternoon", () => {
    expect(view(FRI_1829)[0]).toBe("2026-12-25 evening");
    expect(view(FRI_1029)[0]).toBe(`2026-12-25 ${ALL}`);
    expect(view(FRI_1030)[0]).toBe("2026-12-25 afternoon/evening");
    expect(view(FRI_1440)[0]).toBe("2026-12-25 evening");
    expect(view(FRI_1000)).toEqual([`2026-12-25 ${ALL}`, `${SAT} ${ALL}`, `${MON} ${ALL}`]);
  });
  it("Saturday 21:00: Sunday tomorrow is skipped, the window ends Tuesday", () => {
    expect(view(SAT_2100)).toEqual([`${MON} ${ALL}`, `${TUE} ${ALL}`]);
  });
  it("a brand with afternoon-only slots offers only afternoons, and today's only until 14:30", () => {
    expect(view(FRI_1000, { allowedSlots: ["afternoon"] })).toEqual(["2026-12-25 afternoon", `${SAT} afternoon`, `${MON} afternoon`]);
    expect(view(FRI_1440, { allowedSlots: ["afternoon"] })).toEqual([`${SAT} afternoon`, `${MON} afternoon`]);
  });
  it("a brand's shorter window, and no re-attempts at all", () => {
    expect(view(FRI_2146, { reattemptWindowDays: 1 })).toEqual([`${SAT} ${ALL}`]);
    expect(view(FRI_2146, { reattemptWindowDays: 0 })).toEqual([]);
    expect(view(FRI_2146, { allowedActions: { reattempt: false, address_update: true, prepaid: true, rto: true } })).toEqual([]);
  });
});

// ================================================================ checkAction: re-attempts

describe("checkAction propose_reattempt", () => {
  const ports = makePorts();
  const propose = (date: string, slot: string): ModelAction => ({ kind: "propose_reattempt", date, slot } as ModelAction);

  it("a bookable day and slot becomes the pending re-attempt", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146)), propose(SAT, "evening"), ports);
    expect(v).toEqual({ ok: true, pending: { type: "reattempt", date: SAT, slot: "evening", dayOffset: 1 } });
    const m = await checkAction(guardCtx(wakefit(FRI_2146)), propose(MON, "morning"), ports);
    expect(m).toEqual({ ok: true, pending: { type: "reattempt", date: MON, slot: "morning", dayOffset: 3 } });
  });

  it("Sunday (Kartik's neighbour plan): refused with the reason and the exact bookable list", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146)), propose(SUN, "morning"), ports);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.code).toBe("sunday");
    expect(v.feedback).toContain("Sunday 27 Dec morning: no deliveries on Sundays");
    expect(v.feedback).toContain(`Bookable: Sat 26 Dec (${SAT}) morning/afternoon/evening; Mon 28 Dec (${MON}) morning/afternoon/evening`);
    expect(v.fallback).toContain("we don't deliver on Sundays");
    expect(v.fallback).toContain("Saturday, 26 Dec (tomorrow)");
    expect(v.fallback).toContain("Monday, 28 Dec");
    expect(v.fallback).not.toContain("Sunday, 27");
  });

  it("the fallback speaks the customer's language and script", async () => {
    const hi = await checkAction(guardCtx(wakefit(FRI_2146), { lang: "hi" }), propose(SUN, "evening"), ports);
    const ta = await checkAction(guardCtx(wakefit(FRI_2146), { lang: "ta" }), propose(SUN, "evening"), ports);
    const hinglish = await checkAction(guardCtx(wakefit(FRI_2146), { lang: "hinglish" }), propose(SUN, "evening"), ports);
    expect(!hi.ok && hi.fallback).toMatch(/रविवार को डिलीवरी नहीं होती.*शनिवार, 26 दिसंबर.*सोमवार, 28 दिसंबर/u);
    expect(!ta.ok && ta.fallback).toMatch(/ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.*சனி.*திங்கள்/u);
    expect(!hinglish.ok && hinglish.fallback).toMatch(/Sunday ko delivery nahi hoti.*Saturday, 26 Dec.*Monday, 28 Dec/u);
  });

  it("on a call the fallback has no brackets and no clock times", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146, { channel: "voice" })), propose(SUN, "evening"), ports);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.fallback).not.toMatch(/[()]/);
    expect(v.fallback).not.toMatch(/\bPM\b|\bnoon\b|\d–\d/);
    expect(v.fallback).toContain("Saturday, 26 Dec, tomorrow or Monday, 28 Dec: morning, afternoon or evening");
  });

  it("Tuesday or Wednesday (out of town): beyond the window", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146)), propose(TUE, "morning"), ports);
    expect(v.ok || v.code).toBe("beyond_window");
    expect(!v.ok && v.feedback).toContain("up to 3 days ahead (last day Monday 28 Dec)");
    expect(!v.ok && v.fallback).toContain("within the next 3 days");
  });

  it("today's evening at 19:40 and after 20:00: slot passed", async () => {
    for (const now of [FRI_1940, FRI_2005]) {
      const v = await checkAction(guardCtx(wakefit(now)), propose("2026-12-25", "evening"), ports);
      expect(v.ok || v.code).toBe("slot_passed");
      expect(!v.ok && v.fallback).toContain("today's delivery slots are already over");
    }
    // 18:29 still takes it.
    const ok = await checkAction(guardCtx(wakefit(FRI_1829)), propose("2026-12-25", "evening"), ports);
    expect(ok).toEqual({ ok: true, pending: { type: "reattempt", date: "2026-12-25", slot: "evening", dayOffset: 0 } });
    // 14:40: the afternoon is gone, the evening is not.
    const pm = await checkAction(guardCtx(wakefit(FRI_1440)), propose("2026-12-25", "afternoon"), ports);
    expect(!pm.ok && pm.code).toBe("slot_passed");
    expect(!pm.ok && pm.fallback).toContain("that time slot is already over for today");
  });

  it("a slot the brand doesn't offer", async () => {
    const ctx = wakefit(FRI_2146, { brandCfg: { allowedSlots: ["afternoon"] } });
    const v = await checkAction(guardCtx(ctx), propose(SAT, "morning"), ports);
    expect(!v.ok && v.code).toBe("slot_not_offered");
    expect(!v.ok && v.feedback).toContain("only offers afternoon");
    expect(!v.ok && v.fallback).toContain("Saturday, 26 Dec (tomorrow) or Monday, 28 Dec: afternoon");
    const ok = await checkAction(guardCtx(ctx), propose(SAT, "afternoon"), ports);
    expect(ok.ok).toBe(true);
  });

  it("refuses garbage: a past date, a non-date, an unknown slot", async () => {
    const g = guardCtx(wakefit(FRI_2146));
    const past = await checkAction(g, propose("2026-12-24", "morning"), ports);
    expect(!past.ok && past.code).toBe("not_bookable");
    expect(!past.ok && past.feedback).toContain("that date has passed");
    for (const bad of ["tomorrow", "26-12-2026", "2026-02-30", ""]) {
      const v = await checkAction(g, propose(bad, "morning"), ports);
      expect(!v.ok && v.code).toBe("not_bookable");
    }
    const night = await checkAction(g, propose(SAT, "night"), ports);
    expect(!night.ok && night.code).toBe("slot_not_offered");
  });

  it("a brand without re-attempts, and any proposal after the write", async () => {
    const noRe = wakefit(FRI_2146, { brandCfg: { allowedActions: { reattempt: false, address_update: true, prepaid: true, rto: true } } });
    const v = await checkAction(guardCtx(noRe), propose(SAT, "morning"), ports);
    expect(!v.ok && v.code).toBe("action_not_allowed");
    const after = await checkAction(guardCtx(wakefit(FRI_2146), { writeDone: true }), propose(SAT, "morning"), ports);
    expect(!after.ok && after.code).toBe("already_written");
  });
});

// ================================================================ checkAction: confirm

describe("checkAction confirm: only a clear yes to a live read-back writes", () => {
  const ports = makePorts();
  const confirm: ModelAction = { kind: "confirm" };
  const live = { pending: satEvening, readBackLive: true, phase: "awaiting_confirmation" as const };

  it("a clear yes to the live read-back passes", async () => {
    for (const yes of ["yes", "haan kar do", "theek hai", "சரி புக் பண்ணுங்க", "are you dumb, yes book it", "haan saturday evening"]) {
      expect(await checkAction(guardCtx(wakefit(FRI_2146), live, yes), confirm, ports)).toEqual({ ok: true });
    }
  });

  it("'Ja, alles gut' never books: sorry, didn't catch that, shall I book Saturday evening?", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146), live, "Ja, alles gut. Ja, alles gut."), confirm, ports);
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.code).toBe("not_a_clear_yes");
    expect(v.feedback).toContain("not in a language we serve");
    expect(v.fallback).toMatch(/^Sorry, I didn't quite get that\. Just to confirm: we'll deliver on Saturday, 26 Dec \(tomorrow\), evening/);
  });

  it.each(CALL_FJ)("cv_FJ line with a live read-back never confirms: %s", async (line) => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146), live, line), confirm, ports);
    expect(v.ok).toBe(false);
  });

  it("cv_CX: the resigned 'kar do' confirms Saturday morning; the other lines don't", async () => {
    const st = { pending: satMorning, readBackLive: true, lang: "hi" as Lang };
    expect(await checkAction(guardCtx(wakefit(FRI_2146), st, CALL_CX_YES), confirm, ports)).toEqual({ ok: true });
    for (const line of CALL_CX_NOT_YES) expect((await checkAction(guardCtx(wakefit(FRI_2146), st, line), confirm, ports)).ok).toBe(false);
  });

  it("a yes that changes the details is not a yes to this read-back", async () => {
    for (const line of ["yes but evening", "haan monday", "yes saturday morning"]) {
      const v = await checkAction(guardCtx(wakefit(FRI_2146), live, line), confirm, ports);
      expect(!v.ok && v.code).toBe("not_a_clear_yes");
    }
  });

  it("hesitation: no rush, then the read-back again", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146), live, "haan ruko ek minute"), confirm, ports);
    expect(!v.ok && v.code).toBe("hesitation");
    expect(!v.ok && v.fallback).toMatch(/^No rush\. Just to confirm/);
  });

  it("no pending, a stale read-back, a write already done", async () => {
    const none = await checkAction(guardCtx(wakefit(FRI_2146), {}, "yes"), confirm, ports);
    expect(!none.ok && none.code).toBe("no_pending");
    const stale = await checkAction(guardCtx(wakefit(FRI_2146), { pending: satEvening, readBackLive: false }, "yes"), confirm, ports);
    expect(!stale.ok && stale.code).toBe("readback_not_live");
    expect(!stale.ok && stale.fallback).toBe(readBackText({ ctx: wakefit(FRI_2146) }, satEvening, "en"));
    const done = await checkAction(guardCtx(wakefit(FRI_2146), { ...live, writeDone: true }, "yes"), confirm, ports);
    expect(!done.ok && done.code).toBe("already_written");
  });

  it("the refusal texts follow the conversation language", async () => {
    const hi = await checkAction(guardCtx(wakefit(FRI_2146), { ...live, lang: "hi" }, "Christie is here, dear."), confirm, ports);
    expect(!hi.ok && hi.fallback).toMatch(/^माफ़ कीजिए, हम ठीक से समझ नहीं पाए। पुष्टि कर लें: डिलीवरी शनिवार, 26 दिसंबर \(कल\), शाम/u);
    const ta = await checkAction(guardCtx(wakefit(FRI_2146), { ...live, lang: "ta" }, "it."), confirm, ports);
    expect(!ta.ok && ta.fallback).toMatch(/^மன்னிக்கவும், புரியவில்லை\./u);
  });
});

// ================================================================ checkAction: address, prepaid, return, others

describe("checkAction propose_address", () => {
  const addr = (over: Partial<{ line1: string; landmark: string | null; city: string; pincode: string }> = {}): ModelAction => ({
    kind: "propose_address",
    line1: "Flat 12, Shanti Apartments, MG Road",
    landmark: "near SBI ATM",
    city: "Mumbai",
    pincode: "400013",
    ...over,
  });

  it("a complete, serviceable address becomes the pending update (pincode checked once, digits normalised)", async () => {
    const ports = makePorts();
    const v = await checkAction(guardCtx(wakefit(FRI_2146)), addr({ pincode: "४०००१३", landmark: "  " }), ports);
    expect(v).toEqual({ ok: true, pending: { type: "address_update", line1: "Flat 12, Shanti Apartments, MG Road", landmark: null, city: "Mumbai", pincode: "400013" } });
    expect(ports.pincodeCalls).toEqual(["400013"]);
  });

  it("incomplete: no house number or no pincode (no TMS call)", async () => {
    const ports = makePorts();
    for (const a of [addr({ line1: "MG Road" }), addr({ pincode: "" })]) {
      const v = await checkAction(guardCtx(wakefit(FRI_2146)), a, ports);
      expect(!v.ok && v.code).toBe("address_incomplete");
    }
    expect(ports.pincodeCalls).toEqual([]);
  });

  it("a missing city is the delivery city, never a reason to ask again (held-out CONV142)", async () => {
    const g = guardCtx(wakefit(FRI_2146));
    const v = await checkAction(g, addr({ city: "" }), makePorts());
    expect(v.ok && v.pending).toMatchObject({ type: "address_update", city: g.ctx.currentAddress.city });
  });

  it("a malformed pincode is invalid before any lookup", async () => {
    const ports = makePorts();
    for (const pin of ["40001", "012345", "4000133", "abcdef"]) {
      const v = await checkAction(guardCtx(wakefit(FRI_2146)), addr({ pincode: pin }), ports);
      expect(!v.ok && v.code).toBe("pincode_invalid");
    }
    expect(ports.pincodeCalls).toEqual([]);
  });

  it("TMS answers: invalid, not serviceable; a known-rejected pincode and a cached answer skip the lookup", async () => {
    const invalid = await checkAction(guardCtx(wakefit(FRI_2146)), addr(), makePorts({ checkPincode: () => ({ valid: false, serviceable: false }) }));
    expect(!invalid.ok && invalid.code).toBe("pincode_invalid");
    const ns = await checkAction(guardCtx(wakefit(FRI_2146)), addr({ pincode: "999999" }), makePorts());
    expect(!ns.ok && ns.code).toBe("pincode_not_serviceable");
    expect(!ns.ok && ns.fallback).toContain("we don't deliver to pincode 999999");
    const ports = makePorts();
    const rejected = await checkAction(guardCtx(wakefit(FRI_2146), { rejectedPincodes: ["400013"] }), addr(), ports);
    expect(!rejected.ok && rejected.code).toBe("pincode_not_serviceable");
    const cached = await checkAction(guardCtx(wakefit(FRI_2146), { checkedPincodes: { "400013": { valid: true, serviceable: true } } }), addr(), ports);
    expect(cached.ok).toBe(true);
    expect(ports.pincodeCalls).toEqual([]);
  });

  it("TMS down (null or a throw): refused with a hand-off friendly line, nothing guessed", async () => {
    const down = await checkAction(guardCtx(wakefit(FRI_2146)), addr(), makePorts({ checkPincode: () => null }));
    expect(!down.ok && down.code).toBe("tms_unavailable");
    expect(!down.ok && down.fallback).toBe(T.tmsUnavailable("en"));
    const throws = makePorts();
    throws.checkPincode = async () => {
      throw new Error("boom");
    };
    const t = await checkAction(guardCtx(wakefit(FRI_2146)), addr(), throws);
    expect(!t.ok && t.code).toBe("tms_unavailable");
  });

  it("a brand without address changes", async () => {
    const ctx = wakefit(FRI_2146, { brandCfg: { allowedActions: { reattempt: true, address_update: false, prepaid: true, rto: true } } });
    const v = await checkAction(guardCtx(ctx), addr(), makePorts());
    expect(!v.ok && v.code).toBe("action_not_allowed");
  });
});

describe("checkAction propose_prepaid, propose_return and the actions without a write", () => {
  const ports = makePorts();
  it("prepaid: allowed with cash due; refused when the brand forbids it or nothing is due", async () => {
    expect(await checkAction(guardCtx(wakefit(FRI_2146)), { kind: "propose_prepaid" }, ports)).toEqual({ ok: true, pending: { type: "prepaid" } });
    const off = wakefit(FRI_2146, { brandCfg: { allowedActions: { reattempt: true, address_update: true, prepaid: false, rto: true } } });
    const v = await checkAction(guardCtx(off), { kind: "propose_prepaid" }, ports);
    expect(!v.ok && v.code).toBe("action_not_allowed");
    expect(!v.ok && v.fallback).toBe(T.prepaidNotAvailable("en"));
    const paid = await checkAction(guardCtx(wakefit(FRI_2146, { codAmount: 0 })), { kind: "propose_prepaid" }, ports);
    expect(!paid.ok && paid.code).toBe("action_not_allowed");
  });
  it("return: allowed with a short reason slug (no free text reaches the TMS); refused when the brand forbids it", async () => {
    const v = await checkAction(guardCtx(wakefit(FRI_2146)), { kind: "propose_return", reason: "Customer said <PHONE_1> is wrong!! Return it" }, ports);
    expect(v).toEqual({ ok: true, pending: { type: "rto", reason: "customer_said_is_wrong_return_it" } });
    const empty = await checkAction(guardCtx(wakefit(FRI_2146)), { kind: "propose_return", reason: "" }, ports);
    expect(empty.ok && empty.pending).toEqual({ type: "rto", reason: "customer_request" });
    const off = wakefit(FRI_2146, { brandCfg: { allowedActions: { reattempt: true, address_update: true, prepaid: true, rto: false } } });
    const no = await checkAction(guardCtx(off), { kind: "propose_return", reason: "x" }, ports);
    expect(!no.ok && no.code).toBe("action_not_allowed");
  });
  it("none, handoff, opt_out and close pass (they change nothing on the order)", async () => {
    for (const a of [{ kind: "none" }, { kind: "handoff", reason: "asked" }, { kind: "opt_out" }, { kind: "close", reason: "done" }] as ModelAction[]) {
      expect(await checkAction(guardCtx(wakefit(FRI_2146)), a, ports)).toEqual({ ok: true });
    }
  });
  it("the guard never mutates the state it reads", async () => {
    const g = guardCtx(wakefit(FRI_2146), { pending: satEvening, readBackLive: true }, "yes");
    const before = JSON.stringify(g.state);
    await checkAction(g, { kind: "confirm" }, ports);
    await checkAction(g, { kind: "propose_reattempt", date: SUN, slot: "morning" }, ports);
    checkReply(g, "Saturday evening, shall I book it?", "en", { proposed: satEvening });
    expect(JSON.stringify(g.state)).toBe(before);
  });
});

// ================================================================ checkReply

describe("checkReply", () => {
  const g = (channel: "chat" | "voice" = "chat", over: Partial<AgentState> = {}) => guardCtx(wakefit(FRI_2146, { channel }), over);

  it("passes a plain good reply unchanged", () => {
    expect(checkReply(g(), "We don't deliver on Sundays. Saturday or Monday works. Which one suits your neighbour?", "en", {})).toEqual({
      ok: true,
      reply: "We don't deliver on Sundays. Saturday or Monday works. Which one suits your neighbour?",
    });
  });

  it("refuses promises; a refusal of a discount is not a promise", () => {
    for (const bad of ["We'll give you a discount for the trouble.", "You will get a full refund.", "आपको रिफंड मिलेगा।", "Free delivery next time!", "தள்ளுபடி தருவோம்."]) {
      const v = checkReply(g(), bad, bad.match(/[\u0900-\u097F]/) ? "hi" : bad.match(/[\u0B80-\u0BFF]/) ? "ta" : "en", {});
      expect(v.ok || v.code).toBe("promise_in_reply");
    }
    expect(checkReply(g(), "Sorry, we can't offer a discount, but we can deliver tomorrow.", "en", {}).ok).toBe(true);
  });

  it("the script must match the language (brand and item names may stay in Latin)", () => {
    expect(checkReply(g(), "आपका Wakefit का Kurta कल आ सकता है। किस समय आएँ?", "hi", {}).ok).toBe(true);
    expect(checkReply(g(), "உங்கள் Wakefit Kurta நாளை வரும். எந்த நேரம் வசதி?", "ta", {}).ok).toBe(true);
    expect(checkReply(g(), "Aapka Kurta kal aa sakta hai. Kis time aayein?", "hinglish", {}).ok).toBe(true);
    const cases: [string, Lang][] = [
      ["Your Kurta can come tomorrow. What time?", "hi"],
      ["Aapka Kurta kal aa sakta hai.", "hi"],
      ["Your Kurta can come tomorrow.", "ta"],
      ["आपका Kurta कल आएगा।", "ta"],
      ["आपका Kurta कल आएगा।", "en"],
      ["நாளை வரும்.", "hinglish"],
    ];
    for (const [text, lang] of cases) {
      const v = checkReply(g(), text, lang, {});
      expect(v.ok || v.code).toBe("reply_wrong_script");
    }
  });

  it("an English reply in a Hinglish chat is refused; a Hinglish read-back with the address in it passes (dev CONV259)", () => {
    const v = checkReply(g(), "Got it: House 14, 2nd Cross, Kamaraj Nagar, landmark Reliance Fresh, Mumbai 400021. Shall I update your address with this?", "hinglish", {});
    expect(v.ok || v.code).toBe("reply_wrong_script");
    expect(checkReply(g(), "Samajh gaya: House 14, 2nd Cross, Kamaraj Nagar, Reliance Fresh ke paas, Mumbai 400021. Address update kar dein?", "hinglish", {}).ok).toBe(true);
    expect(checkReply(g(), "Ho gaya! ✅", "hinglish", {}).ok).toBe(true);
  });

  it("empty replies are refused (on a call, emoji alone is empty)", () => {
    for (const e of ["", "   ", "…"]) expect((checkReply(g(), e, "en", {}) as { code?: string }).code).toBe("reply_empty");
    expect((checkReply(g("voice"), "👍🙏", "en", {}) as { code?: string }).code).toBe("reply_empty");
  });

  it("on a call emoji are stripped", () => {
    expect(checkReply(g("voice"), "Done! ✅ See you Saturday 🙏", "en", {})).toEqual({ ok: true, reply: "Done! See you Saturday" });
  });

  it("too long: cut at the last sentence that fits; one endless sentence is refused", () => {
    const s = "This is a sentence about the delivery. ";
    const long = s.repeat(20).trim(); // ~780 chars
    const v = checkReply(g(), long, "en", {});
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.reply.length).toBeLessThanOrEqual(REPLY_CAP.chat);
      expect(v.reply.endsWith("delivery.")).toBe(true);
    }
    const voice = checkReply(g("voice"), s.repeat(10).trim(), "en", {});
    expect(voice.ok && voice.reply.length).toBeLessThanOrEqual(REPLY_CAP.voice);
    const endless = checkReply(g(), "word ".repeat(200), "en", {});
    expect(endless.ok || endless.code).toBe("reply_too_long");
  });

  it("a fresh proposal that names its day and slot passes in any language and wording", () => {
    const ok: [string, Lang][] = [
      ["Saturday evening works. Shall I book it?", "en"],
      ["Tomorrow evening then, shall I book it?", "en"],
      ["So the 26th, in the evening. Book it?", "en"],
      ["Toh kal shaam ko, book kar dein?", "hinglish"],
      ["Saturday shaam theek rahega?", "hinglish"],
      ["तो शनिवार शाम को, बुक कर दें?", "hi"],
      ["तो कल शाम, बुक कर दें?", "hi"],
      ["அப்போ சனிக்கிழமை மாலை, புக் பண்ணலாமா?", "ta"],
      ["நாளை மாலையில் வரலாமா?", "ta"],
    ];
    for (const [text, lang] of ok) expect(checkReply(g(), text, lang, { proposed: satEvening })).toEqual({ ok: true, reply: text });
  });

  it("a fresh proposal that doesn't read it back gets the canonical read-back appended", () => {
    const v = checkReply(g(), "Sure, I understand your neighbour can take it.", "en", { proposed: satEvening });
    expect(v.ok && v.reply).toBe(`Sure, I understand your neighbour can take it.\n${readBackText({ ctx: wakefit(FRI_2146) }, satEvening, "en")}`);
    const voice = checkReply(g("voice"), "Got it, your neighbour can take it.", "en", { proposed: satEvening });
    expect(voice.ok && voice.reply).toBe("Got it, your neighbour can take it. Just to confirm: we'll deliver on Saturday, 26 Dec, tomorrow, evening. Shall I book it?");
    const hi = checkReply(g(), "ठीक है।", "hi", { proposed: satEvening });
    expect(hi.ok && hi.reply).toContain("पुष्टि कर लें: डिलीवरी शनिवार, 26 दिसंबर (कल), शाम (4–8 बजे) में होगी।");
  });

  it("a proposal reply that names another day or slot is refused (it would contradict the read-back)", () => {
    for (const text of ["Monday evening then. Shall I book it?", "Saturday morning then. Shall I book it?"]) {
      const v = checkReply(g(), text, "en", { proposed: satEvening });
      expect(v.ok || v.code).toBe("reply_missing_readback");
      expect(!v.ok && v.fallback).toBe(readBackText({ ctx: wakefit(FRI_2146) }, satEvening, "en"));
    }
  });

  it("prepaid, return and address proposals must name what changes", () => {
    expect(checkReply(g(), "You can pay ₹399 online with a link. Switch it?", "en", { proposed: { type: "prepaid" } })).toEqual({ ok: true, reply: "You can pay ₹399 online with a link. Switch it?" });
    const pp = checkReply(g(), "Sure.", "en", { proposed: { type: "prepaid" } });
    expect(pp.ok && pp.reply).toContain("pay ₹399 online instead of cash");
    const rto = checkReply(g(), "Okay.", "en", { proposed: { type: "rto", reason: "x" } });
    expect(rto.ok && rto.reply).toContain("return your Kurta to Wakefit");
    const a: PendingAction = { type: "address_update", line1: "Flat 12, MG Road", landmark: null, city: "Mumbai", pincode: "400013" };
    const addr = checkReply(g(), "Thanks, got it.", "en", { proposed: a });
    expect(addr.ok && addr.reply).toContain("Mumbai – 400013");
  });

  it("refusal fallbacks: the read-back when one is live or proposed, else the open question", () => {
    const live = checkReply(g("chat", { pending: satEvening, readBackLive: true }), "", "en", {});
    expect(!live.ok && live.fallback).toBe(readBackText({ ctx: wakefit(FRI_2146) }, satEvening, "en"));
    const open = checkReply(g(), "", "en", {});
    expect(!open.ok && open.fallback.length).toBeGreaterThan(10);
    expect(!open.ok && open.fallback).toMatch(/Saturday|Sat/);
  });
});

// ================================================================ forcedAction

describe("forcedAction", () => {
  const g = (raw: string, blockedPhrases: string[] = []) => guardCtx(wakefit(FRI_2146, { brandCfg: { blockedPhrases } }), {}, raw);
  it.each(["STOP", "stop", "please stop messaging me", "unsubscribe", "मैसेज मत भेजो", "message mat bhejo", "மெசேஜ் அனுப்ப வேண்டாம்", "don't call me again"])("opt-out wins over the model: %s", (raw) => {
    expect(forcedAction(g(raw))).toEqual({ kind: "opt_out" });
  });
  it("brand blocked phrases always go to a person; STOP still wins", () => {
    expect(forcedAction(g("I will send a LEGAL   notice", ["legal notice"]))).toEqual({ kind: "handoff", reason: "blocked_phrase" });
    expect(forcedAction(g("stop", ["stop"]))).toEqual({ kind: "opt_out" });
  });
  it.each(["yes", "Can we do it on Sunday?", "abhi call mat karo", "No. No. No.", "stop asking me the same thing, just deliver on Saturday"])("no override: %s", (raw) => {
    expect(forcedAction(g(raw, ["legal notice"]))).toBeNull();
  });
});

// ================================================================ readBackText

describe("readBackText", () => {
  const chat = { ctx: wakefit(FRI_2146) };
  const voice = { ctx: wakefit(FRI_2146, { channel: "voice" }) };

  it("chat: the vetted confirmation templates", () => {
    expect(readBackText(chat, satEvening, "en")).toBe(T.confirmReattempt("en", "Saturday, 26 Dec (tomorrow)", "evening (4–8 PM)"));
    expect(readBackText(chat, { type: "prepaid" }, "hinglish")).toContain("₹399 cash ki jagah online pay karenge");
    expect(readBackText(chat, { type: "rto", reason: "x" }, "ta")).toContain("Wakefit-க்கு திருப்பி அனுப்புவோம்");
  });

  it("the day comes from the pending date, so a conversation past midnight still reads the right day", () => {
    const nextDay = { ctx: wakefit(new Date("2026-12-25T19:00:00.000Z")) }; // Sat 00:30 IST
    expect(readBackText(nextDay, satEvening, "en")).toContain("Saturday, 26 Dec (today)");
  });

  it("voice: no 'Reply Yes', no tap hints, no brackets, no clock times, in every language", () => {
    const en = readBackText(voice, satEvening, "en");
    expect(en).toBe("Just to confirm: we'll deliver on Saturday, 26 Dec, tomorrow, evening. Shall I book it?");
    const hi = readBackText(voice, satEvening, "hi");
    expect(hi).toBe("पुष्टि कर लें: डिलीवरी शनिवार, 26 दिसंबर, कल, शाम में होगी। क्या बुक कर दें?");
    const ta = readBackText(voice, satEvening, "ta");
    expect(ta).not.toContain("பதிலளியுங்கள்");
    expect(ta).toContain("மாலை");
    const hinglish = readBackText(voice, satEvening, "hinglish");
    expect(hinglish).not.toContain("likhiye");
    for (const p of [{ type: "prepaid" }, { type: "rto", reason: "x" }] as PendingAction[]) {
      for (const lang of ["en", "hinglish", "hi", "ta"] as Lang[]) {
        const t = readBackText(voice, p, lang);
        expect(t).not.toMatch(/[()]|Reply|likhiye|लिखें|பதிலளியுங்கள்/u);
      }
    }
    const addr = readBackText(voice, { type: "address_update", line1: "Flat 12, MG Road", landmark: null, city: "Mumbai", pincode: "400013" }, "en");
    expect(addr).toBe("Just to confirm, your new address is: Flat 12, MG Road. Landmark: none. Mumbai – 400013. Is this correct?");
  });

  it("chat read-backs use a brand's vetted override; calls keep the spoken default", () => {
    const ctx = wakefit(FRI_2146, { brandCfg: { templateOverrides: { confirm_reattempt: { en: "Confirming {day}, {slot}. OK to book?" } } } });
    expect(readBackText({ ctx }, satEvening, "en")).toBe("Confirming Saturday, 26 Dec (tomorrow), evening (4–8 PM). OK to book?");
    expect(readBackText({ ctx: { ...ctx, channel: "voice" } }, satEvening, "en")).toContain("Just to confirm");
  });
});

describe("isClearYes: a yes followed by a separate remark", () => {
  it.each(["ya send it. and your delivery guy didn't even call me", "ya send it. and tell your delivery guys to pick up the phone, he called once and left in 10 seconds", "go for it mate", "Yes, book it. Your courier never called me though."])("%s is a yes", (t) => {
    expect(isClearYes(t)).toBe(true);
  });
  it.each(["Yes. Actually no.", "yes. not tomorrow", "Okay. But Saturday doesn't work.", "Yes. Wait.", "Ja, alles gut. Ja, alles gut.", "Okay. Is it the evening one?", "Yes. Pincode 400013."])("%s is not", (t) => {
    expect(isClearYes(t)).toBe(false);
  });
});

describe("isClearYesFor: natural long yeses from the persona simulator (25 Dec)", () => {
  const FRI = new Date("2026-12-25T16:16:00.000Z");
  const satEve = { type: "reattempt" as const, date: "2026-12-26", slot: "evening" as const, dayOffset: 1 };
  const mon = new Date("2026-12-28T05:00:00.000Z");
  const wedMor = { type: "reattempt" as const, date: "2026-12-30", slot: "morning" as const, dayOffset: 2 };
  it("'Yes, book it for Saturday evening, my neighbour will collect it and pay the three ninety nine cash.' is a yes", () => {
    expect(isClearYesFor("Yes, book it for Saturday evening, my neighbour will collect it and pay the three ninety nine cash.", FRI, satEve)).toBe(true);
  });
  it("'हाँ बेटा, परसों सुबह ठीक है। बुधवार को मेरा बेटा घर पर रहेगा।' is a yes to Wednesday morning", () => {
    expect(isClearYesFor("हाँ बेटा, परसों सुबह ठीक है। बुधवार को मेरा बेटा घर पर रहेगा।", mon, wedMor)).toBe(true);
  });
  it("a yes with a question about the booking is not (the agent answers first)", () => {
    expect(isClearYesFor("Yes please, Saturday evening works, my neighbour will take it. Cash on delivery, right, three ninety nine?", FRI, satEve)).toBe(false);
  });
  it("a long yes that names another slot is not", () => {
    expect(isClearYesFor("Yes, book it for Saturday morning, my neighbour will collect it.", FRI, satEve)).toBe(false);
  });
  it("'okay so the thing is I'm out of town till Wednesday' is still not a yes", () => {
    expect(isClearYesFor("okay so the thing is I'm out of town till Wednesday", FRI, satEve)).toBe(false);
  });
});

describe("isClearYesFor: repeating the slot's hours and the COD amount (persona simulator, 25 Dec)", () => {
  const MON = new Date("2026-12-28T02:00:00.000Z");
  const monMor = { type: "reattempt" as const, date: "2026-12-28", slot: "morning" as const, dayOffset: 0 };
  const wedEve = { type: "reattempt" as const, date: "2026-12-30", slot: "evening" as const, dayOffset: 2 };
  it.each([
    ["Haan bhai, aaj morning 12 baje tak hi kar do, perfect! COD ₹399 hai, cash ready rakhunga.", monMor],
    ["Haan bhai, confirm kar do — aaj Monday 28 Dec, morning 12 baje tak. Cash ready rahega.", monMor],
    ["Haan bilkul, parson shaam 4 se 8 baje theek hai, cash on delivery hi. Book kar do.", wedEve],
  ] as const)("%s", (t, p) => {
    expect(isClearYesFor(t, MON, p, 399)).toBe(true);
  });
  it("another hour outside the slot is still a change", () => {
    expect(isClearYesFor("Haan, parson shaam 9 baje kar do", MON, wedEve, 399)).toBe(false);
  });
});

describe("isClearYes: a firm yes with a side question (live chat, 25 Dec 23:03)", () => {
  it.each(["yes book it. and can she pay by upi at the door?", "yes book it. but can she pay by upi at the door?", "Haan kar do. Cash hi dena hai na?"])("%s is a yes", (t) => {
    expect(isClearYes(t)).toBe(true);
  });
  it.each(["yes. can it be morning instead?", "ok. is it tomorrow?", "Yes please. Can you come on Monday?", "Sure. Will it come by 3?"])("%s is not", (t) => {
    expect(isClearYes(t)).toBe(false);
  });
});
