// On a call the same state machine asks one thing at a time, without clock times, and plain answers
// are not reworded by the model (a chat-length reply read aloud was the first complaint). No network.
import { describe, expect, it } from "vitest";
import { handleCustomerMessage, openQuestionText, startConversation } from "@/lib/agent/engine";
import type { AgentState } from "@/lib/agent/types";
import { toSpeakable } from "@/lib/voice/speakable";
import { makeCtx, makePorts, run } from "./agent.helpers";

const voice = (reason: Parameters<typeof makeCtx>[0], lang: "en" | "hinglish" | "hi" | "ta" = "en") =>
  makeCtx(reason, { channel: "voice", preferredLanguage: lang });
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

describe("the question a call opens with", () => {
  it.each(["en", "hinglish", "hi", "ta"] as const)("asks only for the day, with no clock times (%s)", (lang) => {
    const ctx = voice("CUSTOMER_NOT_REACHABLE", lang);
    const q = toSpeakable(openQuestionText(ctx, startConversation(ctx).state), lang, { now: ctx.now });
    expect(q).not.toMatch(/\d\s*(to|se|से|முதல்)\s*\d/); // no "4 to 8"
    expect(q).not.toMatch(/morning|subah|सुबह|காலை/i); // the time comes next
    expect(words(q)).toBeLessThanOrEqual(16);
  });

  it("chat keeps the full menu", () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { preferredLanguage: "en" });
    expect(openQuestionText(ctx, startConversation(ctx).state)).toMatch(/evening \(4–8 PM\)/);
  });
});

describe("a voice turn", () => {
  it("asks the time next with bare slot names, then reads back and books once", async () => {
    const r = await run(voice("CUSTOMER_NOT_REACHABLE"), ["tomorrow", "evening", "yes"]);
    expect(r.turns[0].replies.join(" ")).toMatch(/morning, afternoon or evening\?/);
    expect(r.turns[0].replies.join(" ")).not.toMatch(/4–8/);
    expect(r.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "evening" })]);
  });

  it("asks for one address piece at a time", async () => {
    const r = await run(voice("ADDRESS_ISSUE"), ["the address is wrong"]);
    const ask = r.turns[0].replies.at(-1) ?? "";
    expect(ask).toMatch(/house|flat/i);
    expect(ask).not.toMatch(/pincode/i);
  });

  // Off-script turns (a complaint, a side question) are reworded on a call too: tests/agent.compose.test.ts.
  it("an on-script answer is never reworded by the model", async () => {
    const ports = makePorts({ nluMode: "rules" });
    let composed = 0;
    ports.compose = async () => {
      composed++;
      return null;
    };
    const ctx = voice("CUSTOMER_NOT_REACHABLE");
    const s: AgentState = startConversation(ctx).state;
    await handleCustomerMessage(ctx, s, "come tomorrow evening", ports);
    expect(composed).toBe(0);
  });
});

describe("why are you calling", () => {
  it.each([
    ["en", "why are you calling me? what's the scene?"],
    ["en", "Why do you need to come? Where do you need to come?"],
    ["hinglish", "aap kyun call kar rahe ho, kya baat hai?"],
    ["hi", "आप किस बारे में कॉल कर रहे हैं?"],
    ["ta", "நீங்கள் ஏன் அழைத்தீர்கள்?"],
  ] as const)("%s: %s gets who we are, the parcel and the reason, then the question", async (lang, text) => {
    const ctx = voice("CUSTOMER_NOT_REACHABLE", lang);
    const r = await run(ctx, [text]);
    const out = r.turns[0].replies.join(" ");
    expect(out).toContain("Dellivery");
    expect(out).toContain("Kurta");
    expect(r.state.phase).not.toBe("handed_off");
    expect(r.turns[0].decisions.map((d) => d.type)).toContain("why_contact_answered");
  });
});
