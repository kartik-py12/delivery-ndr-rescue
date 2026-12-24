import { describe, expect, it } from "vitest";
import { actionPhrase, describeDecision } from "@/lib/ops/decisions";

const reattempt = { type: "reattempt", date: "2026-12-26", slot: "evening", dayOffset: 2 };

describe("describeDecision", () => {
  it("puts the write request and confirmation in plain words", () => {
    const asked = describeDecision({ kind: "write_requested", action: reattempt });
    expect(asked.title).toMatch(/^Asked to write: re-attempt Sat 26 Dec, evening$/);
    expect(asked.tone).toBe("accent");
    const done = describeDecision({ kind: "write_succeeded", action: reattempt });
    expect(done.title).toBe("Write confirmed: re-attempt Sat 26 Dec, evening");
    expect(done.tone).toBe("ok");
  });

  it("names the hand-off reason", () => {
    expect(describeDecision({ kind: "handoff", reason: "change_after_write" })).toMatchObject({ title: "Handed to the desk: change after write", tone: "warn" });
  });

  it("describes every pending action type without the street line", () => {
    expect(actionPhrase({ type: "prepaid" })).toBe("switch to prepaid");
    expect(actionPhrase({ type: "rto", reason: "customer_refused" })).toBe("return to origin (customer refused)");
    const addr = describeDecision({ kind: "write_requested", action: { type: "address_update", line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", city: "Pune", pincode: "411001" } });
    expect(addr.title).toBe("Asked to write: address update to pincode 411001, Pune");
    expect(JSON.stringify(addr)).not.toMatch(/Shanti|SBI/);
  });

  it("explains a message the bot did not answer and a pincode suggestion", () => {
    expect(describeDecision({ kind: "inbound_ignored", phase: "handed_off" }).title).toBe("Bot stayed quiet: the desk has this conversation");
    expect(describeDecision({ kind: "pincode_suggested", place: "Koramangala", candidates: ["560034", "560095"] }).title).toBe("Suggested pincodes for Koramangala: 560034, 560095");
  });

  it("falls back to the humanized kind and readable fields, never raw JSON", () => {
    const d = describeDecision({ kind: "some_new_kind", requestedOffset: 3, nested: { a: { b: 1 } }, tags: ["x", "y"], action: reattempt, line1: "Flat 302" });
    expect(d.title).toBe("Some new kind");
    expect(d.detail).toBe("requested offset 3 · tags x, y · action re-attempt Sat 26 Dec, evening");
    expect(`${d.title} ${d.detail}`).not.toMatch(/[{}"]|Flat 302/);
    expect(describeDecision({}).title).toBe("Decision");
    expect(describeDecision({ kind: "bare" }).detail).toBeUndefined();
  });
});
