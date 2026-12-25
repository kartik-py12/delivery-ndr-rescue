// Engine fixes found by the messy persona scripts (src/lib/eval/persona-scripts.ts, section "Messy
// real-world callers", 25 Dec 2026): how real Indian customers talk, not happy paths. Each test failed
// before its fix. Offline: fixed clocks, fake TMS, no network.
import { describe, expect, it } from "vitest";
import { understand } from "@/lib/agent/nlu";
import { MON_10, makeCtx, run } from "./agent.helpers";

const types = (r: { decisions: { type: string }[] }) => r.decisions.map((d) => d.type);

describe("the read-back a yes answers is on the record", () => {
  it("a read-back said again (after a side question) is recorded as readback_restated with its action", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", "Which order is this?"]);
    expect(r.state.phase).toBe("awaiting_confirmation");
    const d = r.last.decisions.find((x) => x.type === "readback_restated");
    expect(d?.detail.action).toEqual(r.state.pending);
    expect(types(r.last)).not.toContain("confirmation_requested");
  });
});

describe("'whenever / jab bhi / kabhi bhi / eppo venaalum' with no day is a choice of the earliest slot", () => {
  const nlu = (t: string, openQuestion: "slot" | "time_for_day" = "slot") => understand(t, { openQuestion, goal: null });
  it.each([
    "Whenever, any day is fine. I'm mostly at home.",
    "any day works for me",
    "Jab bhi aao, kabhi bhi aa jao, ghar pe hi rehta hoon.",
    "koi bhi din chalega",
    "जब भी आना हो आ जाइए",
    "எப்போ வேணாலும் வாங்க, வீட்டுல தான் இருப்பேன்.",
  ])("%s", (t) => expect(nlu(t).asap).toBe(true));

  it("not when a day or time is given, when the day is already chosen, or in a hedge", () => {
    expect(nlu("tomorrow, any time").asap).toBeFalsy();
    expect(nlu("kabhi bhi", "time_for_day").asap).toBeFalsy();
    expect(nlu("I'll tell you whenever I know").asap).toBeFalsy();
  });

  it("the engine proposes the earliest slot as a read-back (no write yet)", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Whenever, any day is fine."]);
    expect(r.state.phase).toBe("awaiting_confirmation");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 0, slot: "morning" });
    expect(r.ports.writes).toHaveLength(0);
  });
});

describe("'nobody was home' explains a miss; it does not blame anyone", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it("an excuse, not a complaint, so no apology for our fault", async () => {
    const t = "Actually my son had taken my phone to school and I was at my sister's place the whole day, so nobody was home, and I only saw the missed call at night, so I am really sorry for the trouble. Tomorrow evening is better.";
    expect(nlu(t).complaint).toBe(false);
    expect(nlu(t).excuse).toBe(true);
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), [t]);
    expect(types(r.last)).not.toContain("complaint_acknowledged");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });
  it("'I was home the whole day and nobody came' is still a complaint", () => {
    expect(nlu("I was home the whole day and nobody came!").complaint).toBe(true);
    expect(nlu("we were home all day").complaint).toBe(true);
  });
});

describe("side questions real callers ask", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it.each(["Which one? I ordered like 3 things this week.", "which parcel? I have many orders coming", "Kaunsa wala? Maine 2-3 cheezein mangayi hain", "कौन सा वाला? मैंने तीन चीज़ें मंगाई थीं"])("'%s' asks which order", (t) => {
    expect(nlu(t).orderQuestion).toBe(true);
    expect(nlu(t).offTopic).toBe(false);
  });
  it.each(["Are you a girl? Your voice is so sweet.", "are you a boy or a girl?", "Tum ladki ho kya?", "क्या आप लड़की हैं?", "நீங்க பொண்ணா?"])("'%s' gets the automated-assistant answer", (t) => {
    expect(nlu(t).askBot).toBe(true);
  });
});

describe("asks for a senior or a person, in every language", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it.each([
    "I don't want to talk to a machine. Get me your senior.",
    "This is the third time. Connect me to your supervisor.",
    "Senior se baat karao mujhe",
    "तीसरी बार हो रहा है ये, किसी सीनियर से बात कराओ।",
    "मैनेजर से बात करवाइए",
    "எனக்கு ஒரு மனுஷங்க கிட்ட பேசணும், பாட் வேண்டாம்.",
    "மேனேஜர் கிட்ட பேசணும்",
  ])("'%s' asks for a person", (t) => expect(nlu(t).askHuman).toBe(true));

  it("the Tamil 'I want a person, not a bot' hands off; it is not a refusal of the parcel", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: "ta" }), ["எனக்கு ஒரு மனுஷங்க கிட்ட பேசணும், பாட் வேண்டாம்."]);
    expect(r.state.phase).toBe("handed_off");
    expect(r.state.pending).toBeUndefined();
  });
});

describe("STOP in Hindi and Tamil, said the way people say it", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it.each(["मुझे दोबारा मैसेज मत करना, बंद करो ये सब।", "दोबारा कॉल मत करना", "dobara call mat karna", "இனிமே கால் பண்ணாதீங்க", "Don't call me again."])("'%s' opts out", (t) => expect(nlu(t).optOut).toBe(true));
  it.each(["अभी कॉल मत करो, बाद में", "abhi call mat karo, baad mein", "stop calling me, deliver tomorrow"])("'%s' is not an opt-out", (t) => expect(nlu(t).optOut).toBe(false));
});

describe("'bakwas service' is a complaint about us, not abuse to close on", () => {
  it("the first reply 'teesri baar ho raha hai, bakwas service hai tumhari' gets an apology and carries on", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: "hinglish" }), ["Teesri baar ho raha hai yaar, bakwas service hai tumhari."]);
    expect(types(r.last)).not.toContain("closed_abuse");
    expect(r.state.phase).not.toBe("closed");
    expect(types(r.last)).toContain("complaint_acknowledged");
  });
});

describe("a bare 'bakwas service hai tumhari' as the whole first reply is still closed politely", () => {
  it.each(["bakwas service hai tumhari", "बकवास सर्विस है तुम्हारी"])("%s", async (t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: "hinglish" }), [t]);
    expect(types(r.last)).toContain("closed_abuse");
  });
});

describe("'is this a scam? I won't give an OTP' is answered: who we are, which parcel, no OTP asked", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it.each([
    "How do I know this isn't a scam? Everyone is getting fraud calls these days.",
    "Will you ask me for an OTP or send some link? I don't share OTP with anyone.",
    "Ye fraud call toh nahi hai na? OTP vagera nahi dunga main.",
    "ये कोई फ्रॉड कॉल तो नहीं है? मैं OTP नहीं दूँगा।",
    "இது மோசடி கால் இல்லையே? OTP சொல்ல மாட்டேன்.",
  ])("%s", (t) => {
    const u = nlu(t);
    expect(u.scamWorry).toBe(true);
    expect(u.offTopic).toBe(false);
    expect(u.intents).not.toContain("unclear");
  });

  it.each([
    ["en", "How do I know this isn't a scam?", /Dellivery[\s\S]*Kurta[\s\S]*Snitch[\s\S]*OTP/],
    ["hinglish", "Ye fraud call toh nahi hai na?", /Dellivery[\s\S]*Snitch[\s\S]*Kurta[\s\S]*OTP/],
    ["hi", "ये कोई फ्रॉड कॉल तो नहीं है?", /Dellivery[\s\S]*Snitch[\s\S]*Kurta[\s\S]*OTP/],
    ["ta", "இது மோசடி கால் இல்லையே?", /Dellivery[\s\S]*Snitch[\s\S]*Kurta[\s\S]*OTP/],
  ] as const)("%s: the answer, then the open question, no apology, nothing written", async (lang, t, re) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [t]);
    const said = r.last.replies.join(" ");
    expect(said).toMatch(re);
    expect(types(r.last)).toContain("scam_worry_answered");
    expect(types(r.last)).not.toContain("unclear");
    expect(r.ports.writes).toHaveLength(0);
    expect(said).not.toMatch(/sorry|maaf|माफ़|மன்னிக்க/i);
  });

  it("an OTP for the doorstep is not promised away: the answer only says this assistant won't ask for one", async () => {
    const r = await run(makeCtx("COD_NOT_READY", { now: MON_10 }), ["Will you ask me for an OTP or send some link? I don't share OTP with anyone."]);
    expect(r.last.replies.join(" ")).toMatch(/I won't ask/);
    expect(r.last.replies.join(" ")).not.toMatch(/never ask|courier (won't|will not)/i);
  });
});

describe("a pause at the read-back ('hmm', 'hold on... yes go ahead') says the read-back again, so the next yes can book", () => {
  for (const pause of ["hmm", "Hold on, Mummy I'm on a call! ... sorry, yes go ahead.", "ம்ம்", "ek sec... haan"])
    it(`'${pause}' writes nothing and restates the read-back; then 'yes' books it once`, async () => {
      const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 });
      const r = await run(ctx, ["Tomorrow evening", pause]);
      expect(r.ports.writes).toHaveLength(0);
      expect(r.state.phase).toBe("awaiting_confirmation");
      // Said again: by the pause path (readback_restated) or by the write guard (a fresh confirmation_requested).
      expect(r.last.decisions.some((d) => ["readback_restated", "confirmation_requested"].includes(d.type) && JSON.stringify(d.detail.action) === JSON.stringify(r.state.pending))).toBe(true);
      expect(r.last.replies.join(" ")).toMatch(/Tuesday/);
      const r2 = await run(ctx, ["Tomorrow evening", pause, "Yes"]);
      expect(r2.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "evening" })]);
    });

  it("a real deferral ('let me check with my wife and tell you') just gives time; a later yes gets the read-back again first", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 });
    const r = await run(ctx, ["Tomorrow evening", "Let me check with my wife and tell you", "Yes"]);
    expect(types(r.turns[1])).toContain("hedge_wait");
    expect(types(r.turns[1])).not.toContain("readback_restated");
    expect(r.ports.writes).toHaveLength(0);
    expect(types(r.last)).toContain("write_blocked_needs_readback");
  });
});

describe("'today itself, right now' late at night offers the earliest slot as a read-back", () => {
  it("22:30: says today is over and reads back tomorrow morning in one turn", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: new Date("2026-12-28T17:00:00.000Z") }), ["Can you send it today itself? Right now?"]);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
    expect(r.ports.writes).toHaveLength(0);
  });
  it("'right now' and 'abhi ke abhi' are ASAP", () => {
    for (const t of ["send it right now", "abhi ke abhi bhej do"]) expect(understand(t, { openQuestion: "slot", goal: null }).asap, t).toBe(true);
  });
});

describe("STT writes 'for' for 'four': 'after for pm' is the evening", () => {
  it.each(["Tomorrow after for pm is good.", "tomorrow after for"])("%s", (t) => expect(understand(t, { openQuestion: "slot", goal: null }).slot).toBe("evening"));
  it("'for tomorrow' is not a time", () => expect(understand("for tomorrow please", { openQuestion: "slot", goal: null }).slot).toBeNull());
});

it("'I don't have cash right now' is not ASAP (handwritten EXT067)", () => {
  expect(understand("I don't have cash right now", { openQuestion: "prepaid_or_slot", goal: null }).asap).toBeFalsy();
});

describe("a bare 'haan' to 'pay online, or a new day with cash?' is not a choice", () => {
  it.each(["Haan.", "yes", "ok"])("'%s' asks which one, nothing proposed", async (t) => {
    const r = await run(makeCtx("COD_NOT_READY", { now: MON_10, preferredLanguage: "hinglish" }), [t]);
    expect(r.state.pending).toBeUndefined();
    expect(r.state.openQuestion).toBe("prepaid_or_slot");
    expect(r.last.replies.join(" ")).toMatch(/online/i);
  });
  it("'online kar dunga' still switches to prepaid (read back first)", async () => {
    const r = await run(makeCtx("COD_NOT_READY", { now: MON_10, preferredLanguage: "hinglish" }), ["haan online kar dunga"]);
    expect(r.state.pending).toEqual({ type: "prepaid" });
  });
});

it("on a call the scam answer drops the lead-in, so the turn stays one breath", async () => {
  const r = await run(makeCtx("COD_NOT_READY", { now: MON_10, channel: "voice" }), ["Will you ask me for an OTP or send some link? I don't share OTP with anyone."]);
  const said = r.last.replies.join(" ");
  expect(said).not.toMatch(/Fair question/);
  expect(said).toMatch(/OTP/);
});

describe("'what time is evening exactly?' at the read-back is answered with the window, and nothing is written", () => {
  for (const channel of ["chat", "voice"] as const)
    it(channel, async () => {
      const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, channel });
      const r = await run(ctx, ["Tomorrow evening.", "Ok? What time is evening exactly?"]);
      expect(r.ports.writes).toHaveLength(0);
      expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
      expect(r.last.replies.join(" ")).toMatch(/4 and 8/);
      expect(r.last.replies.join(" ")).not.toBe(r.turns[0].replies.join(" "));
      const r2 = await run(ctx, ["Tomorrow evening.", "Ok? What time is evening exactly?", "Okay, book it."]);
      expect(r2.ports.writes).toHaveLength(1);
    });
  it.each([
    ["hinglish", "Kal shaam.", "Shaam matlab kitne baje?", /4 se 8/],
    ["hi", "कल शाम।", "शाम को कितने बजे?", /4 से 8/],
    ["ta", "நாளை சாயங்காலம்.", "மாலை என்றால் எத்தனை மணிக்கு?", /4 முதல் 8/],
  ] as const)("%s", async (lang, day, q, re) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [day, q]);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.last.replies.join(" ")).toMatch(re);
  });
});

describe("an office address ('5th floor, Tower B, DLF Cyber City') is a full address", () => {
  it("parses without the lead-in and reads back the office in one turn", async () => {
    const t = "Please deliver to my office instead: 5th floor, Tower B, DLF Cyber City, Gurgaon 122002.";
    const u = understand(t, { openQuestion: "address", goal: "address_update" });
    expect(u.address?.line1).toBe("5th floor, Tower B, DLF Cyber City");
    expect(u.address?.pincode).toBe("122002");
    const r = await run(makeCtx("ADDRESS_ISSUE", { now: MON_10 }), [t]);
    // Landmark is asked once at most; then the read-back.
    const r2 = r.state.phase === "awaiting_confirmation" ? r : await run(makeCtx("ADDRESS_ISSUE", { now: MON_10 }), [t, "no landmark"]);
    expect(r2.state.pending).toMatchObject({ type: "address_update", line1: "5th floor, Tower B, DLF Cyber City", pincode: "122002" });
  });
  it("'Sector 21' or '2nd Cross' alone is still not a house number", async () => {
    const { hasHouseNumber } = await import("@/lib/agent/nlu");
    expect(hasHouseNumber("Sector 21, Noida")).toBe(false);
    expect(hasHouseNumber("5th floor, Tower B, DLF Cyber City")).toBe(true);
    expect(hasHouseNumber("3rd floor, Wing C, Lodha Park")).toBe(true);
    expect(hasHouseNumber("2nd floor")).toBe(false);
  });
});

describe("a pincode spoken in words (as STT writes it on a call) is a pincode", () => {
  it.each([
    ["Flat 7, Green Park Society, Andheri East, pincode four zero zero zero six nine.", "400069"],
    ["pin code is four double zero zero six nine", "400069"],
    ["मकान नंबर 14, गांधी नगर, पिनकोड चार शून्य शून्य शून्य छह आठ।", "400068"],
    ["pincode char sau... chaar zero zero zero paanch zero", "400050"],
  ])("%s", (t, pin) => expect(understand(t, { openQuestion: "address", goal: "address_update" }).address?.pincode).toBe(pin));
  it("small counts stay words ('two three things', 'one day')", async () => {
    const { normalizeDigits } = await import("@/lib/agent/nlu/text");
    expect(normalizeDigits("I ordered two three things, come one day")).toBe("I ordered two three things, come one day");
  });
});

describe("'the third time' is a count, not the 3rd of the month", () => {
  it.each(["This is the third time your guy didn't show up. Useless service.", "it's the 2nd time this happened", "for the second time"])("%s", (t) => {
    expect(understand(t, { openQuestion: "slot", goal: null }).day).toBeNull();
  });
  it("'the third' and '26th December' are still dates", () => {
    expect(understand("come on the third", { openQuestion: "slot", goal: null }).day).toMatchObject({ kind: "date", day: 3 });
    expect(understand("26th December evening", { openQuestion: "slot", goal: null }).day).toMatchObject({ kind: "date", day: 26 });
  });
  it("the complaint gets an apology and the day question, not 'we can only schedule within 3 days'", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["This is the third time your guy didn't show up. Useless service."]);
    expect(types(r.last)).not.toContain("slot_rejected");
    expect(r.state.openQuestion).toBe("slot");
  });
});

describe("on a call the generic hand-off doesn't point to 'this chat'", () => {
  it.each(["en", "hinglish", "hi"] as const)("%s", async (lang) => {
    const { toSpeakable } = await import("@/lib/voice/speakable");
    const T = await import("@/lib/agent/templates");
    const spoken = toSpeakable(T.handoffGeneric(lang, "Dellivery support, right here in this chat"), lang, { now: MON_10, reasonCode: "CUSTOMER_NOT_REACHABLE" });
    expect(spoken).not.toMatch(/this chat|isi chat|इसी चैट|reach us at|contact kar sakte|संपर्क कर सकते/i);
    expect(spoken).toMatch(/team|टीम/i);
  });
});

it("Tamil: on a call the hand-off doesn't say the reply comes 'in this conversation' or read out the chat contact", async () => {
  const { toSpeakable } = await import("@/lib/voice/speakable");
  const T = await import("@/lib/agent/templates");
  for (const line of [T.humanHandoff("ta", "Dellivery support, right here in this chat"), T.handoffGeneric("ta", "Dellivery support, right here in this chat")]) {
    const spoken = toSpeakable(line, "ta", { now: MON_10, reasonCode: "CUSTOMER_NOT_REACHABLE" });
    expect(spoken).not.toMatch(/உரையாடல|this chat|தொடர்பு கொள்ளலாம்/);
    expect(spoken).toMatch(/குழு/);
  }
});

describe("'I'm driving, call me later' is a callback request: short, polite, to the desk, nothing written", () => {
  it.each([
    ["en", "I'm driving right now, call me later."],
    ["hinglish", "Abhi busy hoon, baad mein call karna."],
    ["hi", "अभी गाड़ी चला रहा हूँ, बाद में कॉल करना।"],
    ["ta", "இப்போ பிஸியா இருக்கேன், அப்புறம் கால் பண்ணுங்க."],
  ] as const)("%s", async (lang, t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [t]);
    expect(r.state.phase).toBe("handed_off");
    expect(r.state.handoffReason).toBe("callback_requested");
    expect(r.ports.writes).toHaveLength(0);
    expect(types(r.last)).not.toContain("unclear");
    expect(r.last.replies.join(" ")).not.toMatch(/this chat|isi chat|इसी चैट|samajh nahi|समझ नहीं/i);
  });
  it("'call me later, tomorrow evening is fine' books tomorrow evening instead (the day wins)", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Busy now. Tomorrow evening is fine, call me later if needed."]);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
  });
});

describe("'haan bolo', 'yeah, tell me', 'who...' mid-pickup: say who we are and why, then the question", () => {
  it.each([
    ["en", "Yeah, tell me."],
    ["en", "Hello? Haan... sorry, who... one sec."],
    ["hinglish", "Haan wo... ek sec... haan bolo."],
    ["hi", "हाँ, बोलिए।"],
    ["ta", "சொல்லுங்க."],
  ] as const)("%s: %s", async (lang, t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [t]);
    expect(types(r.last)).toContain("why_contact_answered");
    expect(r.last.replies.join(" ")).toMatch(/Dellivery/);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.pending).toBeUndefined();
  });
  it("'haan bolo' at a read-back is not a why-question (and not a write either)", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: "hinglish" }), ["Kal shaam", "haan bolo"]);
    expect(types(r.last)).not.toContain("why_contact_answered");
  });
});

it("'ek accha phone batao' / 'कोई अच्छी फ़िल्म बताओ' are still small talk, not a go-ahead", () => {
  for (const t of ["Ek accha phone batao", "कोई अच्छी फ़िल्म बताओ"]) expect(understand(t, { openQuestion: "slot", goal: null }).whyContact, t).toBeFalsy();
});

describe("'ok?' (a question back) at the read-back is not a yes; 'ok' and '👍🏽' are", () => {
  for (const q of ["ok?", "haan?", "theek hai?", "சரியா?"])
    it(`'${q}' asks again, writes nothing`, async () => {
      const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", q]);
      expect(r.ports.writes).toHaveLength(0);
      expect(r.state.phase).toBe("awaiting_confirmation");
    });
  for (const y of ["ok", "👍🏽", "haan theek hai"])
    it(`'${y}' books it`, async () => {
      const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", y]);
      expect(r.ports.writes).toHaveLength(1);
    });
});

describe("negation and self-correction around a day or time", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it("'kal subah... nahi nahi shaam ko' is the evening (the correction wins)", () => {
    expect(nlu("Haan haan, kal subah... nahi nahi shaam ko").slot).toBe("evening");
  });
  it("'shaam ko nahi' is still not the evening", () => {
    expect(nlu("kal shaam ko nahi").slot).toBeNull();
  });
  it.each(["aaj nahi", "not tomorrow", "आज नहीं", "kal nahi aaya koi"])("'%s' names no day", (t) => expect(nlu(t).day).toBeNull());
  it("'kal nahi, parso subah' is the day after tomorrow", () => {
    expect(nlu("kal nahi, parso subah").day).toMatchObject({ kind: "offset", offset: 2 });
  });
});
describe("'Haan kar do... arey nahi ruko' / 'no wait' at the read-back pause; they don't drop the choice", () => {
  it.each(["Haan kar do... arey nahi ruko", "no wait"])("%s", async (t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", t]);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
    expect(r.state.phase).toBe("awaiting_confirmation");
  });
  it("'no, make it morning' still changes the slot", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", "no wait, make it morning"]);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
  });
});
describe("'after 9 pm?' is answered honestly: deliveries end at 8 PM", () => {
  it("no 'Sure', the evening slot named as the latest, nothing proposed for 9 PM", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["can you deliver after 9 pm?"]);
    const said = r.last.replies.join(" ");
    expect(said).not.toMatch(/^Sure/);
    expect(said).toMatch(/8 PM/);
    expect(r.state.pending).toBeUndefined();
  });
});


describe("a night-time hour ('raat 10 baje', '10 pm') is past the last slot, never the morning", () => {
  const nlu = (t: string) => understand(t, { openQuestion: "slot", goal: null });
  it.each(["raat 10 baje aana", "kal raat 9 baje", "रात 9 बजे", "tomorrow at 10 pm", "can you deliver after 9 pm?"])("'%s': no slot, late hours", (t) => {
    const u = nlu(t);
    expect(u.slot).toBeNull();
    expect(u.lateHours).toBe(true);
  });
  it.each([
    ["subah 10 baje", "morning"],
    ["kal 8 baje raat ko", "evening"],
    ["7 pm tomorrow", "evening"],
    ["shaam 6 baje", "evening"],
    ["10 baje", "morning"],
  ])("'%s' is %s", (t, slot) => expect(nlu(t).slot).toBe(slot));
});

describe("'can you repeat?', 'kya bola? phir se bolo', 'awaaz nahi aa rahi' get the question again, not 'sorry, I didn't get that'", () => {
  it.each([
    ["en", "Sorry, I did not catch that, can you repeat?"],
    ["hinglish", "Kya bola? Phir se bolo"],
    ["hinglish", "Hello hello? Awaaz nahi aa rahi"],
    ["hi", "क्या कहा? फिर से बोलिए"],
    ["ta", "என்ன சொன்னீங்க? மறுபடியும் சொல்லுங்க"],
  ] as const)("%s: %s", async (lang, t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [t]);
    expect(types(r.last)).not.toContain("unclear");
    expect(types(r.last)).not.toContain("redirected");
    expect(types(r.last)).toContain("repeat_requested");
    expect(r.state.openQuestion).toBe("slot");
    expect(r.state.pending).toBeUndefined();
  });
  it("at the read-back, 'repeat please' says the same read-back again (no 'sorry'), nothing written", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", "repeat please"]);
    expect(types(r.last)).not.toContain("unclear");
    expect(r.last.replies.join(" ")).not.toMatch(/didn't (quite )?get/);
    expect(r.last.replies.join(" ")).toMatch(/Tuesday/);
    expect(r.ports.writes).toHaveLength(0);
  });
});

describe("'kitne baje aayega exactly?' gets an honest answer, not 'I can only help with your delivery'", () => {
  it.each([["hinglish", "Kitne baje aayega exactly?"], ["en", "What time exactly will he come?"]] as const)("%s", async (lang, t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10, preferredLanguage: lang }), [t]);
    expect(types(r.last)).not.toContain("redirected");
    expect(types(r.last)).toContain("exact_time_answered");
    expect(r.last.replies.join(" ")).not.toMatch(/\bwill (definitely )?come at\b/i);
  });
});

describe("'I moved to Pune last week' starts an address change", () => {
  it.each(["I moved to Pune last week", "ghar shift ho gaya hai", "हमने घर बदल लिया है"])("%s", (t) => {
    expect(understand(t, { openQuestion: "slot", goal: "reattempt" }).addressChange).toBe(true);
  });
});

describe("'the delivery boy asked for 50 rupees extra' is a complaint (apology, no refund promise)", () => {
  it.each(["Delivery boy ne 50 rupaye zyada maange the", "your guy asked me for extra money", "डिलीवरी वाले ने ज़्यादा पैसे माँगे"])("%s", async (t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), [t]);
    expect(types(r.last)).toContain("complaint_acknowledged");
    expect(r.last.replies.join(" ")).not.toMatch(/refund (it|you)|we'?ll refund|wapas kar denge/i);
  });
});

describe("more ways to say 'wait' never write at a read-back", () => {
  it.each(["haan... thehro ek minute, haan theek hai", "हाँ... ठहरिए, हाँ ठीक है", "yes, one moment... yes", "சரி... கொஞ்சம் பொறுங்க... சரி"])("%s", async (t) => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", t]);
    expect(r.ports.writes).toHaveLength(0);
    expect(r.state.phase).toBe("awaiting_confirmation");
  });
});
