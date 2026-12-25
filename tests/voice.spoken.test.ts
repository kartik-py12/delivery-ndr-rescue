// What a call actually says: the real templates, run through the voice channel's state machine and
// toSpeakable, must sound like a person on the phone, not a screen read aloud (Kartik's test calls,
// 25 Dec: "two eight December", "(AWB ending 5888)", "What time suits you:", an IVR). No network.
import { describe, expect, it } from "vitest";
import { openQuestionText, startConversation } from "@/lib/agent/engine";
import * as T from "@/lib/agent/templates";
import type { Lang } from "@/lib/brands/config";
import { callName, openingLine, spokenReason, voiceLines } from "@/lib/voice/lines";
import { slotPhrase } from "@/lib/voice/phrasebook";
import { toSpeakable } from "@/lib/voice/speakable";
import { makeCtx, MON_10, run } from "./agent.helpers";

const voice = (lang: Lang, reason: Parameters<typeof makeCtx>[0] = "CUSTOMER_NOT_REACHABLE") => makeCtx(reason, { channel: "voice", preferredLanguage: lang });
const speak = (text: string, lang: Lang) => toSpeakable(text, lang, { now: MON_10, reasonCode: "CUSTOMER_NOT_REACHABLE" });
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Things a phone agent never says. */
function expectSpoken(s: string, lang: Lang = "en") {
  expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
  expect(s).not.toMatch(/[₹()✅]/);
  expect(s).not.toMatch(/\bAWB\b|A W B/);
  expect(s).not.toMatch(/Reply Yes|likhiye|लिखें/);
  expect(s).not.toMatch(/:\s*[^?.!।]*\?/); // no "What time suits you: ...?"
  if (lang === "en") expect(s).not.toMatch(/\b\d{1,2} (Dec|December)\b/); // no digits for the day
}

describe("English call turns", () => {
  it("asks the day with today first and no digits", () => {
    const ctx = voice("en");
    const q = speak(openQuestionText(ctx, startConversation(ctx).state), "en");
    expect(q).toBe("Which day works for you? We can come any day from today till Thursday the thirty-first.");
  });

  it("books a slot in natural spoken turns, each short with one question at the end", async () => {
    const r = await run(voice("en"), ["tomorrow", "evening", "yes"]);
    const said = r.turns.map((t) => speak(t.replies.join("\n\n"), "en"));
    expect(said[0]).toBe("Sure, tomorrow, Tuesday the twenty-ninth. Would you like it in the morning, afternoon or evening?");
    expect(said[1]).toBe("Just to confirm, that's tomorrow, Tuesday the twenty-ninth, in the evening between four and eight. Shall I book it?");
    expect(said[2]).toBe("All done! We'll bring your Kurta tomorrow, Tuesday the twenty-ninth, in the evening between four and eight. Please keep 549 rupees ready in cash.");
    for (const s of said) {
      expectSpoken(s);
      expect(words(s)).toBeLessThanOrEqual(25);
      expect((s.match(/\?/g) ?? []).length).toBeLessThanOrEqual(1);
    }
  });

  it("answers 'why are you calling?' in the call's own words", async () => {
    const r = await run(voice("en"), ["why are you calling me? what's the scene?"]);
    const s = speak(r.turns[0].replies.join("\n\n"), "en");
    expect(s).toBe(
      "I'm calling from Dellivery about your Kurta from Snitch. Our courier came by with it but couldn't reach you, so I'd love to set up a new delivery time with you. Which day works for you? We can come any day from today till Thursday the thirty-first.",
    );
    expectSpoken(s);
  });

  it("answers 'which order is this?' without reading out the AWB", async () => {
    const r = await run(voice("en"), ["which order is this? how much do I pay?"]);
    const s = speak(r.turns[0].replies.join("\n\n"), "en");
    expect(s).toMatch(/^It's your Kurta from Snitch, and it's 549 rupees cash on delivery\./);
    expectSpoken(s);
  });

  it("says the month when the day is in the next one", () => {
    const sat = new Date("2027-01-01T04:30:00.000Z"); // Friday 1 Jan 10:00 IST; the 2nd is tomorrow
    expect(toSpeakable("How about Sat, 2 Jan?", "en", { now: new Date("2026-12-31T04:30:00.000Z") })).toBe("How about Saturday the second of January?");
    expect(toSpeakable("How about Sat, 2 Jan?", "en", { now: sat })).toBe("How about tomorrow, Saturday the second?");
  });

  it("speaks the nearest-option proposal and the other common lines", () => {
    const day = T.dayLabel(MON_10, 1, "en");
    expect(speak(T.proposeSlot("en", day, T.slotLabel("morning", "en")), "en")).toBe("The earliest we can come is tomorrow, Tuesday the twenty-ninth, in the morning before noon. Shall I book that?");
    expect(speak(T.proposeDay("en", day, T.slotsList(["afternoon", "evening"], "en", true)), "en")).toBe("How about tomorrow, Tuesday the twenty-ninth? Would you like it in the afternoon or evening?");
    expect(speak(T.askTimeForDay("en", T.dayLabel(MON_10, 0, "en"), T.slotsList(["evening"], "en", true)), "en")).toBe("Sure, today, Monday the twenty-eighth. Would the evening work for you?");
    expect(speak(T.botAnswer("en"), "en")).toBe("I'm Dellivery's automated assistant. If you'd like a person from our team instead, just say so.");
    expect(speak(T.humanHandoff("en", "Dellivery support, right here in this chat"), "en")).toBe("Sure, I've passed this to a person on our delivery team. They'll reply to you on chat.");
    expect(speak(T.apology("en"), "en")).toBe("I'm really sorry about that. I've noted what you said.");
    expect(speak(T.hubPickupNotOffered("en"), "en")).toMatch(/on this call/);
    expect(speak(T.abuseClose("en", "Dellivery support, 1800-123-4567"), "en")).not.toMatch(/:/);
  });
});

describe("Hinglish and Hindi call turns", () => {
  it("Hinglish: today first, a natural time question, a read-back and a booked line", async () => {
    const ctx = voice("hinglish");
    expect(speak(openQuestionText(ctx, startConversation(ctx).state), "hinglish")).toBe("Kaunsa din theek rahega? Hum aaj se Thursday 31 December tak kabhi bhi aa sakte hain.");
    const r = await run(ctx, ["kal", "shaam ko", "haan"]);
    const said = r.turns.map((t) => speak(t.replies.join("\n\n"), "hinglish"));
    expect(said[0]).toBe("Theek hai, kal, Tuesday 29 December. Kab aayein, subah, dopahar mein ya shaam ko?");
    expect(said[1]).toBe("Ek baar confirm kar lein, kal, Tuesday 29 December, shaam ko 4 se 8 baje ke beech. Book kar dein?");
    expect(said[2]).toBe("Ho gaya! Kal, Tuesday 29 December, shaam ko 4 se 8 baje ke beech aapke Kurta ki delivery ho jayegi. Bas 549 rupaye cash ready rakhiyega.");
    for (const s of said) expectSpoken(s, "hinglish");
  });

  it("Hindi: the same flow in Devanagari, digits for the day (Sarvam reads them as Hindi numbers)", async () => {
    const ctx = voice("hi");
    expect(speak(openQuestionText(ctx, startConversation(ctx).state), "hi")).toBe("कौन-सा दिन ठीक रहेगा? हम आज से गुरुवार 31 दिसंबर तक कभी भी आ सकते हैं।");
    const r = await run(ctx, ["कल", "शाम को", "हाँ"]);
    const said = r.turns.map((t) => speak(t.replies.join("\n\n"), "hi"));
    expect(said[0]).toBe("ठीक है, कल, मंगलवार 29 दिसंबर। कब आएँ, सुबह, दोपहर में या शाम को?");
    expect(said[1]).toBe("एक बार कन्फ़र्म कर लें, कल, मंगलवार 29 दिसंबर, शाम को 4 से 8 बजे के बीच। बुक कर दें?");
    expect(said[2]).toBe("हो गया! कल, मंगलवार 29 दिसंबर, शाम को 4 से 8 बजे के बीच आपके Kurta की डिलीवरी हो जाएगी। बस 549 रुपये कैश तैयार रखिएगा।");
    for (const s of said) expectSpoken(s, "hi");
  });

  it("answers 'why are you calling?' in spoken Hinglish and Hindi", async () => {
    const hl = await run(voice("hinglish"), ["aap kyun call kar rahe ho, kya baat hai?"]);
    expect(speak(hl.turns[0].replies.join("\n\n"), "hinglish")).toMatch(
      /^Hum Dellivery se call kar rahe hain, aapke Snitch wale Kurta ke baare mein\. Hamare courier aapka parcel lekar aaye the, par aapse baat nahi ho payi\./,
    );
    const hi = await run(voice("hi"), ["आप किस बारे में कॉल कर रहे हैं?"]);
    expect(speak(hi.turns[0].replies.join("\n\n"), "hi")).toMatch(/^हम Dellivery से कॉल कर रहे हैं, आपके Snitch वाले Kurta के बारे में। हमारे कूरियर आपका पार्सल लेकर आए थे/);
  });

  it("Tamil keeps its chat wording, with the relative day first and no brackets", () => {
    const ctx = voice("ta");
    const s = speak(openQuestionText(ctx, startConversation(ctx).state), "ta");
    expect(s).toBe("எந்த நாள் வரலாம்? இன்று முதல் 31 டிசம்பர், வியாழன் வரை ஏதாவது ஒரு நாள்.");
  });
});

describe("slot phrases", () => {
  it("names the window only for a read-back", () => {
    expect(slotPhrase("evening (4–8 PM)", "en")).toBe("in the evening between four and eight");
    expect(slotPhrase("morning (till 12 noon)", "en", false)).toBe("in the morning");
    expect(slotPhrase("shaam (4–8 baje)", "hinglish")).toBe("shaam ko 4 se 8 baje ke beech");
    expect(slotPhrase("दोपहर (12–4 बजे)", "hi")).toBe("दोपहर में 12 से 4 बजे के बीच");
  });
});

describe("the call opening", () => {
  const p = { name: "Kartik", item: "Kurta", brand: "Wakefit", reasonCode: "CUSTOMER_NOT_REACHABLE" };

  it("is one flowing utterance: who, what, why, then the AI and transcript notice", () => {
    expect(openingLine("en", p)).toBe(
      "Hi Kartik, this is Dellivery calling about your Kurta from Wakefit. Our courier came by with it but couldn't reach you, so I'd love to set up a new delivery time with you. Just so you know, I'm an automated assistant, and this call is transcribed for our records.",
    );
    expect(openingLine("hinglish", p)).toBe(
      "Namaste Kartik ji, Dellivery se call hai, aapke Wakefit wale Kurta ke baare mein. Hamare courier aapka parcel lekar aaye the, par aapse baat nahi ho payi. Toh chaliye, delivery ka naya time set kar lete hain. Aapko bata dein, main ek automated assistant hoon, aur is call ka transcript save hota hai.",
    );
  });

  it.each(["en", "hinglish", "hi", "ta"] as const)("keeps the AI disclosure, the transcript notice and the reason (%s)", (lang) => {
    for (const reason of ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY", null]) {
      const o = openingLine(lang, { ...p, reasonCode: reason });
      expect(o).toMatch(/automated|ऑटोमेटेड|தானியங்கி/);
      expect(o).toMatch(/transcri|ट्रांसक्रिप्ट|எழுத்துப்படி/);
      expect(o).toContain(spokenReason(lang, reason));
      expect(o).toContain("Wakefit");
      expect(o).not.toMatch(/[()₹]/);
    }
  });

  it("never greets a placeholder name", () => {
    expect(callName("Guest")).toBe("");
    expect(callName("guest user")).toBe("");
    expect(callName("Asha Verma")).toBe("Asha");
    expect(openingLine("en", { ...p, name: "Guest" })).toMatch(/^Hi, this is Dellivery/);
    expect(openingLine("hi", { ...p, name: "Guest" })).toMatch(/^नमस्ते, Dellivery/);
  });
});

describe("the filler that covers a slow turn", () => {
  it("is a quick human 'one second', not an IVR 'One moment, please'", () => {
    expect(voiceLines("en").filler).toBe("Okay, one second.");
    expect(voiceLines("hinglish").filler).toBe("Ji, ek second.");
    expect(voiceLines("hi").filler).toBe("जी, एक सेकंड।");
  });
});
