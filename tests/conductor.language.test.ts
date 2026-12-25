import { describe, expect, it } from "vitest";
import { turnLanguage } from "@/lib/agent/conductor/language";

describe("conductor reply language is decided in code", () => {
  it("one misheard English line doesn't flip a Hindi call (Kartik, 21:50)", () => {
    expect(turnLanguage("hi", "Christie is here, dear.", "अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?")).toBe("hi");
  });
  it("two English sentences in a row do switch", () => {
    expect(turnLanguage("hi", "Please tell me which day you can come over", "Can you speak in English, I don't follow")).toBe("en");
  });
  it("an explicit request switches at once", () => {
    expect(turnLanguage("hi", "English please", null)).toBe("en");
    expect(turnLanguage("en", "Hindi mein bolo", null)).toBe("hinglish");
  });
  it("Devanagari moves an English call into Hindi in one message", () => {
    expect(turnLanguage("en", "अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?", null)).toBe("hi");
  });
  it("Roman Hinglish moves to Hinglish; short yes words keep the language", () => {
    expect(turnLanguage("en", "haan bhai kal bhej do yaar", null)).toBe("hinglish");
    expect(turnLanguage("hi", "ok", "हाँ")).toBe("hi");
  });
  it("Tamil script moves to Tamil", () => {
    expect(turnLanguage("en", "நாளைக்கு காலையில கொண்டு வாங்க", null)).toBe("ta");
  });
  it("English with a Hindi word or two stays English (persona p06)", () => {
    expect(turnLanguage("en", "Theek hai, that sounds fine. Book it for tomorrow afternoon, 12 to 4 PM.", "Okay, and it's cash on delivery only, right?")).toBe("en");
  });
  it("a Hinglish address message moves an English chat to Hinglish (sample CONV005)", () => {
    expect(turnLanguage("en", "Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010", null)).toBe("hinglish");
  });
});
