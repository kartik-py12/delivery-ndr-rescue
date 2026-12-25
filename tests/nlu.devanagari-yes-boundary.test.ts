import { describe, expect, it } from "vitest";
import { yesNo } from "@/lib/agent/nlu/intents";

// Kartik's Hindi call, 25 Dec 21:50 IST: "चीज़ के लिए कहां आ सकते हो?" ("where would you come, for what?")
// booked a re-attempt in the rules engine because "कहां" contains "हां" (yes).
describe("Devanagari yes words match whole words only", () => {
  it.each(["चीज़ के लिए कहां आ सकते हो?", "कहाँ से बोल रहे हो?", "वहां कोई नहीं है"])("%s is not a yes", (t) => {
    expect(yesNo(t).yes).toBe(false);
  });
  it.each(["हां", "हाँ जी", "हाँजी", "हां कर दो", "जी हाँ, ठीक है"])("%s is a yes", (t) => {
    expect(yesNo(t).yes).toBe(true);
  });
});
