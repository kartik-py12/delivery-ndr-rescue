// Pure text helpers of the geo module (no data file needed).
import { describe, expect, it } from "vitest";
import { extractPlaceMentions } from "@/lib/geo";
import { stripLatinTamilCase, stripTamilCase } from "@/lib/geo/extract";
import { damerauLevenshtein, maxEdits } from "@/lib/geo/fuzzy";
import { cleanOfficeName, compactKey, phoneticKey } from "@/lib/geo/normalize";
import { transliterate, transliterationVariants } from "@/lib/geo/translit";

describe("transliterate", () => {
  it.each([
    ["कपूरथला", "kapurthala"],
    ["गुड़गांव", "gurgaon"],
    ["गुरुग्राम", "gurugram"],
    ["मुंबई", "mumbai"],
    ["दिल्ली", "dilli"],
    ["बेंगलुरु", "bengaluru"],
    ["कोलकाता", "kolkata"],
    ["कोडम्बाक्कम", "kodambakkam"],
    ["கோடம்பாக்கம்", "kodambakkam"],
    ["மதுரை", "madurai"],
    ["அண்ணா நகர்", "anna nagar"],
    ["காஞ்சிபுரம்", "kanjipuram"],
    ["டெல்லி", "delli"],
  ])("%s -> %s", (input, out) => {
    expect(transliterate(input)).toBe(out);
  });

  it("passes Latin text through and keeps mixed text readable", () => {
    expect(transliterate("Koramangala")).toBe("Koramangala");
    expect(transliterate("main कपूरथला mein")).toBe("main kapurthala mein");
  });

  it("offers both romanisations of a word-initial Tamil ச", () => {
    expect(transliterationVariants("சென்னை")).toEqual(["chennai", "sennai"]);
    expect(transliterationVariants("சேலம்")).toContain("selam");
  });
});

describe("normalisation", () => {
  it.each([
    ["Koramangala VI Bk S.O", "Koramangala VI Block"],
    ["New Colony SO Gurgaon", "New Colony"],
    ["Gandhinagar S.O (Dakshina Kannada)", "Gandhinagar"],
    ["KAPURTHALA TOWN SO", "Kapurthala Town"],
    ["New Delhi GPO", "New Delhi"],
    ["Kodambakkam S.O", "Kodambakkam"],
    ["Barabazar H O", "Barabazar"],
    ["BaragBO", "Barag"],
  ])("cleanOfficeName(%s) = %s", (raw, clean) => {
    expect(cleanOfficeName(raw)).toBe(clean);
  });

  it("drops a trailing state/district qualifier", () => {
    expect(cleanOfficeName("Gandhinagar Gujarat HO", ["GUJARAT"])).toBe("Gandhinagar");
  });

  it("joins spacing variants: Gandhi Nagar = Gandhinagar", () => {
    expect(compactKey("Gandhi Nagar")).toBe(compactKey("Gandhinagar"));
  });

  it.each([
    ["Kodambakam", "Kodambakkam"],
    ["Kapoorthala", "Kapurthala"],
    ["Mumbaee", "Mumbai"],
    ["Wadodara", "Vadodara"],
    ["Dhanbad", "Danbad"],
    ["Phagwara", "Fagwara"],
    ["Jawahar", "Javahar"],
  ])("phonetic folding: %s ~ %s", (a, b) => {
    expect(phoneticKey(compactKey(a))).toBe(phoneticKey(compactKey(b)));
  });

  it("keeps different places apart", () => {
    expect(phoneticKey("kapurthala")).not.toBe(phoneticKey("kanpur"));
    expect(phoneticKey("pune")).not.toBe(phoneticKey("puri"));
  });
});

describe("damerauLevenshtein", () => {
  it("counts edits, with a swap of neighbours as one", () => {
    expect(damerauLevenshtein("kapurtul", "kapurtal")).toBe(1);
    expect(damerauLevenshtein("koramangl", "koramangal")).toBe(1);
    expect(damerauLevenshtein("gurgaon", "gurgoan")).toBe(1);
    expect(damerauLevenshtein("abc", "abc")).toBe(0);
    expect(damerauLevenshtein("", "abc")).toBe(3);
  });

  it("stops early once over the bound", () => {
    expect(damerauLevenshtein("kodambakkam", "kolkata", 2)).toBe(3);
  });

  it("tolerates more edits for longer names, none for short ones", () => {
    expect(maxEdits(4)).toBe(0);
    expect(maxEdits(7)).toBe(1);
    expect(maxEdits(10)).toBe(2);
  });
});

describe("Tamil case endings", () => {
  it.each([
    ["கோடம்பாக்கத்தில்", "கோடம்பாக்கம்"],
    ["சென்னையில்", "சென்னை"],
    ["வேலூரில்", "வேலூர்"],
  ])("%s -> %s", (word, base) => {
    expect(stripTamilCase(word)).toBe(base);
  });

  it.each([
    ["chennaiyil", "chennai"],
    ["kodambakkathil", "kodambakkam"],
    ["velooril", "veloor"],
  ])("Latin-script %s -> %s", (word, base) => {
    expect(stripLatinTamilCase(word)).toBe(base);
  });

  it("leaves ordinary English words alone", () => {
    for (const w of ["until", "april", "tamil", "civil"]) expect(stripLatinTamilCase(w)).toBeNull();
  });
});

describe("extractPlaceMentions", () => {
  it.each([
    // English
    ["I live in Koramangla near Forum mall", ["Koramangla"]],
    ["Delivery to Andheri East please", ["Andheri East"]],
    ["Wrong pincode, it's Electronic City Phase 1", ["Electronic City"]],
    // Hinglish
    ["main Kapoorthula mein rehta hoon", ["Kapoorthula"]],
    ["Kodambakkam station ke paas", ["Kodambakkam"]],
    ["mera address Koramangala hai", ["Koramangala"]],
    // Hindi
    ["मैं कपूरथला में रहता हूँ", ["कपूरथला"]],
    // Tamil
    ["நான் கோடம்பாக்கத்தில் இருக்கிறேன்", ["கோடம்பாக்கம்"]],
    ["சென்னையில் இருக்கேன்", ["சென்னை"]],
    ["chennaiyil irukken", ["chennai"]],
    // a bare reply
    ["Kapoorthula", ["Kapoorthula"]],
  ])("%s", (text, expected) => {
    expect(extractPlaceMentions(text).slice(0, expected.length)).toEqual(expected);
  });

  it("splits an address into its place-like segments and skips house details and landmarks", () => {
    const m = extractPlaceMentions("Flat 302, Shanti Apartments, Sector 21, near SBI ATM, Koramangala, Bengaluru");
    expect(m).toEqual(expect.arrayContaining(["Koramangala", "Bengaluru"]));
    for (const bad of ["Shanti", "Shanti Apartments", "SBI ATM", "Sector", "Flat 302"]) expect(m).not.toContain(bad);
  });

  it("drops streets named after people but keeps the locality before a street number", () => {
    expect(extractPlaceMentions("मकान 14, गांधी मार्ग, शिव मंदिर के पास")).toEqual([]);
    expect(extractPlaceMentions("Plot 4, Anna Nagar 2nd Street, Chennai")).toEqual(expect.arrayContaining(["Anna Nagar", "Chennai"]));
  });

  it.each([
    "tomorrow evening",
    "kal shaam",
    "STOP",
    "Yes, correct",
    "Haan sahi hai",
    "I never ordered this. Cancel it.",
    "Main ghar pe nahi tha, parso subah theek hai",
    "evening is better for me",
    "tell me a joke",
    "30 Dec, afternoon",
    "parson dopehar mein bhejna",
    "நாளை மாலை",
    "कल शाम को भेज दो",
  ])("no place in %j", (text) => {
    expect(extractPlaceMentions(text)).toEqual([]);
  });
});
