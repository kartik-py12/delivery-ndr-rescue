// The call language changes only on a clear signal. Kartik's call (25 Dec, 19:31 IST,
// conversation cv_wOKXB0R18ppa): Hinglish opening, a long Hindi answer (switch to Hindi: right), then
// "Yes. Go ahead." flipped the call to English with a different voice for the booked line. And
// "please speak in Hindi" got no answer. An explicit request now switches and re-says the question.
import { describe, expect, it } from "vitest";
import { resolveBrandConfig } from "@/lib/brands/config";
import { llmUnderstanding, type RawParse } from "@/lib/agent/llm";
import { requestedLanguage, shouldSwitchLanguage, substantiveWords } from "@/lib/agent/nlu/language-switch";
import type { AgentContext } from "@/lib/agent/types";
import { makeCtx, makePorts, run, type Run } from "./agent.helpers";

const AT_1931 = new Date("2026-12-25T14:01:00.000Z"); // Friday 25 Dec, 19:31 IST

function wakefitCtx(lang: "en" | "hinglish", channel: "chat" | "voice"): AgentContext {
  return {
    ...makeCtx("CUSTOMER_NOT_REACHABLE", { now: AT_1931, preferredLanguage: lang, channel, codAmount: 399, customerFirstName: "Guest" }),
    awb: "DLV0000005888",
    brand: "Wakefit",
    brandConfig: resolveBrandConfig("Wakefit"),
  };
}

const HINDI_26TH =
  "हां हां sorry भाई वह एक काम करो आप उसका twenty sixth को अगर आप deliver कर सकते हो तो twenty sixth को deliver दूं morning early morning. Afternoon में जाना है.";
const DEVANAGARI = /[\u0900-\u097F]{3}/;
const reply = (r: Run, i: number) => r.turns[i].replies.join(" ");
const langChanges = (r: Run) => r.turns.flatMap((t) => t.decisions.filter((d) => d.type === "language_changed").map((d) => d.detail.to));

describe("shouldSwitchLanguage", () => {
  it("never switches on a short acknowledgement", () => {
    for (const ack of ["Yes. Go ahead.", "ok", "Okay", "haan", "Haan ji", "theek hai", "sure", "Sure, go ahead", "Yes please", "हाँ", "ठीक है", "சரி", "yes yes ok"]) {
      for (const [cur, det] of [
        ["hi", "en"],
        ["en", "hinglish"],
        ["hinglish", "en"],
        ["ta", "en"],
        ["en", "hi"],
      ] as const)
        expect(shouldSwitchLanguage(cur, det, ack), `${ack} ${cur}->${det}`).toBe(false);
    }
  });

  it("switches on a substantial message in another language", () => {
    expect(shouldSwitchLanguage("hinglish", "hi", HINDI_26TH)).toBe(true);
    expect(shouldSwitchLanguage("en", "hinglish", "kal subah aa jao")).toBe(true);
    expect(shouldSwitchLanguage("hi", "en", "Tomorrow morning works better for me")).toBe(true);
    expect(shouldSwitchLanguage("en", "ta", "naalaiku kaalaila varunga")).toBe(true);
    // Hindi, Hinglish and Tamil words are evidence on their own: one real word switches.
    expect(shouldSwitchLanguage("en", "hinglish", "kal")).toBe(true);
    expect(shouldSwitchLanguage("en", "hinglish", "Haan, parso")).toBe(true);
    expect(shouldSwitchLanguage("hinglish", "hi", "कल")).toBe(true);
    // English is guessed from word count alone: three plain words are not enough.
    expect(shouldSwitchLanguage("hi", "en", "Tomorrow morning works")).toBe(false);
    expect(shouldSwitchLanguage("hi", null, "Tomorrow morning works better for me")).toBe(false);
    expect(shouldSwitchLanguage("hi", "hi", "कल सुबह आ जाना")).toBe(false);
  });

  it("counts only words that say something beyond yes/ok, in any script", () => {
    expect(substantiveWords("Yes. Go ahead.")).toBe(0);
    expect(substantiveWords("haan ji theek hai")).toBe(0);
    expect(substantiveWords("कल सुबह आ जाना")).toBe(4);
    expect(substantiveWords("நாளைக்கு காலையில் வாங்க")).toBe(3);
  });
});

describe("requestedLanguage", () => {
  it("reads explicit requests in English, Hinglish, Hindi and Tamil", () => {
    expect(requestedLanguage("please speak in Hindi", "en")).toBe("hinglish");
    expect(requestedLanguage("Bro please speak in Hindi or something", "en")).toBe("hinglish");
    expect(requestedLanguage("Hindi mein baat karo", "en")).toBe("hinglish");
    expect(requestedLanguage("hindi me bolo yaar", "en")).toBe("hinglish");
    expect(requestedLanguage("हिंदी में बोलिए", "en")).toBe("hi");
    expect(requestedLanguage("Hindi please", "en")).toBe("hinglish");
    expect(requestedLanguage("Hindi?", "en")).toBe("hinglish");
    expect(requestedLanguage("English please", "hi")).toBe("en");
    expect(requestedLanguage("can we talk in English", "hinglish")).toBe("en");
    expect(requestedLanguage("English mein bolo", "hi")).toBe("en");
    expect(requestedLanguage("इंग्लिश में बात करो", "hi")).toBe("en");
    expect(requestedLanguage("switch to Tamil", "en")).toBe("ta");
    expect(requestedLanguage("தமிழ்ல பேசுங்க", "en")).toBe("ta");
    expect(requestedLanguage("Tamil la pesunga", "en")).toBe("ta");
    expect(requestedLanguage("do you speak Tamil?", "en")).toBe("ta");
    // The last request wins.
    expect(requestedLanguage("English nahi, Hindi mein bolo", "en")).toBe("hinglish");
  });

  it("asking for Hindi keeps the Hindi script the call already uses", () => {
    expect(requestedLanguage("please speak in Hindi", "hi")).toBe("hi");
    expect(requestedLanguage("हिंदी में बोलो", "hinglish")).toBe("hinglish");
  });

  it("a language named in passing is not a request", () => {
    for (const t of [
      "I was in a meeting, couldn't pick up",
      "Yes. Go ahead.",
      "my name is Tamilselvan",
      "I don't understand Hindi well but ok",
      "the delivery boy spoke only Hindi to my mother",
      "deliver it tomorrow morning",
      "kal subah bhej do",
    ])
      expect(requestedLanguage(t, "en"), t).toBeNull();
  });
});

const YES_EN: Partial<RawParse> = { intents: ["confirm_yes"], confirmation: "yes", language: "en", confidence: 0.95 };
const HINDI_READ: Partial<RawParse> = {
  intents: ["provide_slot", "accept_delivery"],
  day: { offset: 1, weekday: null, next_week: false, date_day: 26, date_month: 12 },
  slot: "morning",
  accepts_delivery: true,
  language: "hi",
  confidence: 0.85,
};

function stub(reads: Partial<RawParse>[]) {
  let i = 0;
  return makePorts({ nluMode: "llm_first", understand: () => llmUnderstanding(reads[Math.min(i++, reads.length - 1)]) });
}

describe.each(["voice", "chat"] as const)("Kartik's 19:31 call (%s)", (channel) => {
  const ctx = wakefitCtx("hinglish", channel);

  // The rules alone don't read "twenty sixth" (nor "Afternoon में जाना है" as "I'm out in the
  // afternoon"), so their run says the day the way they read it; the model run uses his exact words.
  for (const [mode, first, ports] of [
    ["rules", "हां हां sorry भाई वह एक काम करो आप कल सुबह early morning deliver कर दो", () => makePorts({ nluMode: "rules" })],
    ["llm_first", HINDI_26TH, () => stub([HINDI_READ, YES_EN])],
  ] as const) {
    it(`${mode}: "Yes. Go ahead." books once and the booked line stays in Hindi`, async () => {
      const r = await run(ctx, [first, "Yes. Go ahead."], ports());
      expect(r.turns[0].state.lang).toBe("hi");
      expect(r.turns[0].state.phase).toBe("awaiting_confirmation");
      expect(r.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "morning" })]);
      expect(r.state.phase).toBe("done");
      expect(r.state.lang).toBe("hi");
      expect(reply(r, 1)).toMatch(DEVANAGARI);
      expect(langChanges(r)).toEqual(["hi"]);
    });
  }
});

describe.each(["voice", "chat"] as const)("an explicit language request (%s)", (channel) => {
  for (const mode of ["rules", "llm_first"] as const) {
    const ports = () => (mode === "rules" ? makePorts({ nluMode: "rules" }) : stub([{ intents: ["unclear"], language: "en", confidence: 0.5 }]));

    it(`${mode}: while collecting, switches and re-asks the open question in that language`, async () => {
      const ctx = wakefitCtx("en", channel);
      const r = await run(ctx, ["please speak in Hindi"], ports());
      expect(r.state.lang).toBe("hinglish");
      expect(r.ports.writes).toEqual([]);
      const said = reply(r, 0);
      expect(said).toMatch(/Hindi mein/);
      expect(said).not.toMatch(/samajh nahi aaya|didn't quite get/i);
      expect(said).toMatch(/din|kab/i);
      expect(r.state.phase).not.toBe("handed_off");
    });

    it(`${mode}: during a read-back, re-says the read-back in that language and still waits for a yes`, async () => {
      const ctx = wakefitCtx("en", channel);
      const r = await run(ctx, ["tomorrow morning", "English nahi, Hindi mein bolo"], mode === "rules" ? makePorts({ nluMode: "rules" }) : stub([{ intents: ["provide_slot"], day: { offset: 1, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "morning", language: "en", confidence: 0.9 }, { intents: ["unclear"], language: "hi", confidence: 0.5 }]));
      expect(r.turns[0].state.phase).toBe("awaiting_confirmation");
      expect(r.state.phase).toBe("awaiting_confirmation");
      expect(r.state.lang).toBe("hinglish");
      expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "morning" });
      expect(reply(r, 1)).toMatch(/Shanivar|Saturday|26/);
      expect(r.ports.writes).toEqual([]);
    });
  }
});

describe.each(["voice", "chat"] as const)("after the booking (%s)", (channel) => {
  const booked = async (more: string[]) => run(wakefitCtx("en", channel), ["tomorrow morning", "yes", ...more], makePorts({ nluMode: "rules" }));

  it("'please speak in Hindi' re-says the booking in Hindi, without a second write or a hand-off", async () => {
    const r = await booked(["please speak in Hindi"]);
    expect(r.ports.writes).toHaveLength(1);
    expect(r.state.phase).toBe("done");
    expect(r.state.lang).toBe("hinglish");
    expect(reply(r, 2)).toMatch(/Kurta/);
    expect(reply(r, 2)).toMatch(/deliver hoga/);
    expect(r.turns[2].handoff).toBeUndefined();
  });

  it("'repeat that' and 'what time?' repeat the booking; thanks or 'bye bye' get a goodbye; nothing is written twice", async () => {
    for (const ask of ["Sorry, can you repeat that?", "what time?", "kab aayega?", "When are you coming?"]) {
      const r = await booked([ask]);
      expect(r.ports.writes, ask).toHaveLength(1);
      expect(r.state.phase, ask).toBe("done");
      expect(r.turns[2].handoff, ask).toBeUndefined();
      expect(reply(r, 2), ask).toMatch(/Kurta/);
    }
    for (const off of ["bye bye", "nice", "okay bye", "cool thanks"]) {
      const r = await booked([off]);
      expect(r.state.phase, off).toBe("done");
      expect(r.turns[2].handoff, off).toBeUndefined();
    }
    const what = await booked(["wait, what?"]);
    expect(reply(what, 2)).toMatch(/Kurta/);
    expect(what.turns[2].handoff).toBeUndefined();
    const thanks = await booked(["thank you"]);
    expect(thanks.state.phase).toBe("done");
    expect(thanks.ports.writes).toHaveLength(1);
  });

  it("a real change after the booking still goes to a person", async () => {
    const r = await booked(["actually make it Wednesday evening"]);
    expect(r.ports.writes).toHaveLength(1);
    expect(r.turns[2].handoff?.reason).toBe("change_after_write");
  });
});
