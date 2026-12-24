// Place/pincode lookup over the real India Post directory (data/geo/pincodes.json).
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { findPlaces, lookupPincode, preloadGeo, suggestPincodes, PINCODES_RELATIVE_PATH } from "@/lib/geo";
import type { PincodeFile } from "@/lib/geo/types";

beforeAll(() => {
  preloadGeo();
});

describe("data file", () => {
  const file = path.join(process.cwd(), PINCODES_RELATIVE_PATH);

  it("fits the deploy budget and covers the whole country", () => {
    expect(statSync(file).size).toBeLessThanOrEqual(3 * 1024 * 1024);
    const data = JSON.parse(readFileSync(file, "utf8")) as PincodeFile;
    expect(data.format).toBe("dellivery-pincodes/1");
    expect(new Set(data.rows.map((r) => r[0])).size).toBeGreaterThan(19_000);
    expect(data.states.length).toBeGreaterThanOrEqual(36);
  });

  it("records its source and licence", () => {
    const md = readFileSync(path.join(process.cwd(), "data/geo/SOURCE.md"), "utf8");
    expect(md).toMatch(/Government Open Data License/);
    expect(md).toMatch(/data\.gov\.in/);
    expect(md).toMatch(/Department of Posts/);
  });
});

describe("lookupPincode", () => {
  it("returns localities, district and state", () => {
    const r = lookupPincode("144601");
    expect(r).toMatchObject({ pincode: "144601", district: "Kapurthala", state: "Punjab" });
    expect(r?.localities).toContain("Kapurthala");
    expect(lookupPincode("600024")).toMatchObject({ district: "Chennai", state: "Tamil Nadu" });
    expect(lookupPincode("600024")?.localities).toContain("Kodambakkam");
    expect(lookupPincode(" 560034 ")?.localities).toContain("Koramangala");
  });

  it("returns null for malformed or unknown pincodes", () => {
    for (const p of ["", "abc", "12345", "1234567", "000000", "999999"]) expect(lookupPincode(p)).toBeNull();
  });
});

describe("findPlaces: misspellings and old names", () => {
  it.each([
    ["Kapoorthula", "Kapurthala", "Punjab", /^144601$/],
    ["Koramangla", "Koramangala", "Karnataka", /^5600\d\d$/],
    ["Kodambakam", "Kodambakkam", "Tamil Nadu", /^600024$/],
    ["Gurgaon", "Gurugram", "Haryana", /^1220\d\d$/],
    ["Gurugram", "Gurugram", "Haryana", /^1220\d\d$/],
    ["Gurgoan", "Gurugram", "Haryana", /^1220\d\d$/],
    ["Bombay", "Mumbai", "Maharashtra", /^4000\d\d$/],
    ["Mumbai", "Mumbai", "Maharashtra", /^4000\d\d$/],
    ["Bangalore", "Bengaluru", "Karnataka", /^5600\d\d$/],
    ["Madras", "Chennai", "Tamil Nadu", /^6000\d\d$/],
    ["Calcutta", "Kolkata", "West Bengal", /^7000\d\d$/],
    ["Electronic City", "Electronics City", "Karnataka", /^560100$/],
  ])("%s -> %s", (q, name, state, pin) => {
    const [top] = findPlaces(q);
    expect(top).toMatchObject({ name, state });
    expect(top.pincodes[0]).toMatch(pin);
  });

  it("matches Devanagari names", () => {
    expect(findPlaces("कपूरथला")[0]).toMatchObject({ name: "Kapurthala", state: "Punjab" });
    expect(findPlaces("गुड़गांव")[0]).toMatchObject({ name: "Gurugram", kind: "city" });
    expect(findPlaces("मुंबई")[0]).toMatchObject({ name: "Mumbai", kind: "city" });
    expect(findPlaces("कोडम्बाक्कम")[0]).toMatchObject({ name: "Kodambakkam", pincodes: ["600024"] });
    expect(findPlaces("लखनऊ")[0]).toMatchObject({ name: "Lucknow" });
  });

  it("matches Tamil names", () => {
    expect(findPlaces("கோடம்பாக்கம்")[0]).toMatchObject({ name: "Kodambakkam", pincodes: ["600024"] });
    expect(findPlaces("சென்னை")[0]).toMatchObject({ name: "Chennai", kind: "city" });
    expect(findPlaces("மதுரை")[0]).toMatchObject({ name: "Madurai", state: "Tamil Nadu" });
    expect(findPlaces("கோயம்புத்தூர்")[0]).toMatchObject({ name: "Coimbatore" });
  });

  it("ranks places near the customer's current address first", () => {
    // Same name in several states; the current city decides.
    expect(findPlaces("Gandhi Nagar", { city: "Delhi" })[0]).toMatchObject({ name: "Gandhi Nagar", state: "Delhi", pincodes: ["110031"] });
    expect(findPlaces("Gandhi Nagar", { state: "Gujarat" })[0]).toMatchObject({ state: "Gujarat" });
    expect(findPlaces("Gandhi Nagar", { state: "GJ" })[0]?.state).not.toBe("Delhi");
    // The current city may itself be misspelt or an old name.
    expect(findPlaces("Gandhi Nagar", { city: "Dilli" })[0]).toMatchObject({ state: "Delhi" });
    expect(findPlaces("Anna Nagar", { city: "Madras" })[0]).toMatchObject({ name: "Anna Nagar", district: "Chennai", pincodes: ["600040"] });
    expect(findPlaces("Anna Nagar", { city: "Madurai" })[0]).toMatchObject({ district: "Madurai" });
  });

  it("respects the limit and returns nothing for empty or numeric queries", () => {
    expect(findPlaces("Nagar", { limit: 3 }).length).toBeLessThanOrEqual(3);
    expect(findPlaces("")).toEqual([]);
    expect(findPlaces("12")).toEqual([]);
    expect(findPlaces("560034")).toEqual([]);
  });
});

describe("suggestPincodes", () => {
  it("finds a misspelt city in a Hinglish message and asks for the area", () => {
    const s = suggestPincodes("main Kapoorthula mein rehta hoon");
    expect(s).not.toBeNull();
    expect(s!.place).toBe("Kapoorthula");
    expect(s!.matched).toMatchObject({ name: "Kapurthala", state: "Punjab" });
    expect(s!.candidates[0]).toMatchObject({ pincode: "144601", district: "Kapurthala", state: "Punjab" });
    expect(s!.needsLocality).toBe(true);
  });

  it("finds a misspelt locality in an English message", () => {
    const s = suggestPincodes("I live in Koramangla near Forum mall", { city: "Bengaluru" });
    expect(s!.matched).toMatchObject({ name: "Koramangala", kind: "locality", district: "Bengaluru Urban" });
    expect(s!.candidates[0].pincode).toBe("560034");
    expect(s!.needsLocality).toBe(false);
    expect(s!.relationToCurrent).toBe("same_district");
  });

  it("handles Tamil and Hindi script messages", () => {
    expect(suggestPincodes("நான் கோடம்பாக்கத்தில் இருக்கிறேன்", { city: "Chennai" })!.candidates[0]).toMatchObject({ pincode: "600024", locality: "Kodambakkam" });
    expect(suggestPincodes("मैं कपूरथला में रहता हूँ")!.candidates[0].pincode).toBe("144601");
  });

  it("prefers the locality over the city when both are given", () => {
    const s = suggestPincodes("Koramangla, Bangalore");
    expect(s!.matched).toMatchObject({ name: "Koramangala", kind: "locality" });
    expect(s!.candidates[0].pincode).toBe("560034");
    const t = suggestPincodes("I live in Koramangla Bangalore");
    expect(t!.matched.name).toBe("Koramangala");
  });

  it("falls back to the city (asking for the area) when only landmarks and house details are given", () => {
    const s = suggestPincodes("Flat 302, Shanti Apartments, Sector 21, near SBI ATM, Bengaluru");
    expect(s!.matched).toMatchObject({ name: "Bengaluru", kind: "city" });
    expect(s!.needsLocality).toBe(true);
    expect(s!.candidates.every((c) => c.pincode.startsWith("560"))).toBe(true);
  });

  it("maps renamed cities", () => {
    const g = suggestPincodes("Gurgaon");
    expect(g!.matched.name).toBe("Gurugram");
    expect(g!.candidates.map((c) => c.pincode)).toEqual(expect.arrayContaining(["122001"]));
    g!.candidates.forEach((c) => expect(c.pincode).toMatch(/^1220\d\d$/));
    expect(suggestPincodes("Bombay")!.candidates[0].pincode).toBe("400001");
  });

  it("returns at most 3 candidates, best first, with distinct pincodes", () => {
    for (const q of ["Gandhi Nagar", "Model Town", "Anna Nagar", "Bengaluru", "Delhi", "Rampur"]) {
      const s = suggestPincodes(q);
      expect(s).not.toBeNull();
      expect(s!.candidates.length).toBeGreaterThan(0);
      expect(s!.candidates.length).toBeLessThanOrEqual(3);
      expect(new Set(s!.candidates.map((c) => c.pincode)).size).toBe(s!.candidates.length);
    }
  });

  it("uses the customer's current city to settle a common name", () => {
    expect(suggestPincodes("Gandhi Nagar", { city: "Delhi" })!.candidates[0].pincode).toBe("110031");
    expect(suggestPincodes("Anna Nagar", { city: "Chennai" })!.candidates[0].pincode).toBe("600040");
  });

  it("flags a place in another state so the agent can double-check", () => {
    expect(suggestPincodes("Kodambakkam", { city: "Mumbai" })!.relationToCurrent).toBe("other_state");
    expect(suggestPincodes("Kodambakkam")!.relationToCurrent).toBeNull();
  });

  it.each(["tomorrow evening", "kal shaam", "STOP", "Yes, correct", "Haan sahi hai", "wait, I won't be home today", "tell me a joke", ""])(
    "returns null for %j",
    (text) => {
      expect(suggestPincodes(text, { city: "Mumbai" })).toBeNull();
    },
  );

  it("stays silent on every non-address customer turn in the sample conversations", () => {
    const offenders: string[] = [];
    for (const f of ["data/sample_conversations.jsonl", "data/extra_conversations.jsonl"]) {
      for (const line of readFileSync(path.join(process.cwd(), f), "utf8").split("\n").filter(Boolean)) {
        const c = JSON.parse(line) as { reason_code: string; city?: string; customer_turns?: unknown[] };
        if (c.reason_code === "ADDRESS_ISSUE") continue;
        for (const t of c.customer_turns ?? []) {
          if (typeof t !== "string") continue;
          const s = suggestPincodes(t, { city: c.city });
          if (s) offenders.push(`${t} -> ${s.place}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("performance", () => {
  it("answers in well under 20 ms per call once loaded", () => {
    const inputs = [
      "main Kapoorthula mein rehta hoon",
      "I live in Koramangla near Forum mall",
      "நான் கோடம்பாக்கத்தில் இருக்கிறேன்",
      "मैं कपूरथला में रहता हूँ",
      "Flat 302, Shanti Apartments, Sector 21, near SBI ATM, Bengaluru",
      "Koramangla, Bangalore",
      "kal shaam",
      "Gurgaon",
    ];
    const times: number[] = [];
    for (let round = 0; round < 25; round++) {
      for (const text of inputs) {
        const t0 = performance.now();
        suggestPincodes(text, { city: "Bengaluru" });
        times.push(performance.now() - t0);
      }
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    expect(p95).toBeLessThan(20);
    expect(times[times.length - 1]).toBeLessThan(100); // allow a GC pause, never a slow path
  });
});
