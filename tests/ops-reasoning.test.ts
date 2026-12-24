import { describe, expect, it } from "vitest";
import { describeStep, groupWrites, splitTurns, turnHasReasoning, writeHeadline } from "@/lib/ops/turns";
import { activityLine } from "@/lib/ops/activity";
import type { ActivityItem, TimelineEvent } from "@/lib/ops/types";

let id = 0;
const ev = (type: string, payload: Record<string, unknown> = {}, at = "2026-12-24T10:00:00Z"): TimelineEvent => ({ id: ++id, type, conversationId: "cv1", payload, createdAt: at });

describe("splitTurns", () => {
  it("puts the opening in turn 0 and starts a new turn at each customer message", () => {
    const events = [
      ev("ndr_received", { reason: "CUSTOMER_NOT_REACHABLE" }),
      ev("decision", { kind: "conversation_started", reason: "CUSTOMER_NOT_REACHABLE", lang: "hinglish", openQuestion: "slot" }),
      ev("message_out", { author: "bot" }),
      ev("message_in", { channel: "chat" }),
      ev("decision", { kind: "understood", intents: ["provide_slot"], lang: "hinglish" }),
      ev("decision", { kind: "slot_proposed", dayOffset: 2, slot: "evening", date: "2026-12-26" }),
      ev("decision", { kind: "confirmation_requested", action: { type: "reattempt", date: "2026-12-26", slot: "evening" } }),
      ev("message_in", { channel: "chat" }),
    ];
    const turns = splitTurns(events);
    expect(turns).toHaveLength(3);
    expect(turns[0].steps[0].title).toMatch(/Opened for not reachable in Hinglish/);
    expect(turns[1].steps.map((s) => s.kind)).toEqual(["understood", "slot_proposed", "confirmation_requested"]);
    expect(turns[1].steps[0].title).toBe("Understood: reschedule · Hinglish");
    expect(turns[1].steps[2].title).toBe("Read back and waited for yes");
    expect(turns[1].steps[2].detail).toMatch(/re-attempt .*evening/);
    expect(turnHasReasoning(turns[2])).toBe(false);
  });

  it("orders decisions by reasoning, not by insertion (decisions land after the TMS calls)", () => {
    const turns = splitTurns([
      ev("message_in"),
      ev("decision", { kind: "write_failed", code: "TMS_UNAVAILABLE", permanent: false }),
      ev("pincode_checked", { pincode: "560034", valid: true, serviceable: true }),
      ev("decision", { kind: "language_changed", from: "en", to: "ta" }),
      ev("decision", { kind: "understood", intents: ["provide_pincode"], lang: "ta" }),
    ]);
    expect(turns[1].steps.map((s) => s.kind)).toEqual(["language_changed", "understood", "pincode_checked", "write_failed"]);
  });

  it("merges the rules and model readings into one headline marked as the model's", () => {
    const turns = splitTurns([ev("message_in"), ev("decision", { kind: "understood", intents: ["provide_slot"], lang: "en" }), ev("decision", { kind: "llm_understood", intent: "provide_slot", dayOffset: 2, slot: "evening" })]);
    const steps = turns[1].steps;
    expect(steps).toHaveLength(1);
    expect(steps[0].source).toBe("LLM");
    expect(steps[0].detail).toMatch(/rules saw: reschedule/);
  });

  it("never echoes the customer's street line from an address decision", () => {
    const s = describeStep(ev("decision", { kind: "address_proposed", line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", city: "Pune", pincode: "411001" }));
    expect(s?.title).toContain("411001");
    expect(JSON.stringify(s)).not.toContain("Shanti");
    const c = describeStep(ev("decision", { kind: "confirmation_requested", action: { type: "address_update", line1: "Flat 302, Shanti Apartments", city: "Pune", pincode: "411001" } }));
    expect(JSON.stringify(c)).not.toContain("Shanti");
  });

  it("explains model fallbacks, brand wording and arbitration from the current engine", () => {
    expect(describeStep(ev("decision", { kind: "llm_fallback_rules", mode: "llm_first", reason: "timeout" }))?.title).toBe("Model timed out; the rules' reading stands");
    expect(describeStep(ev("decision", { kind: "template_override_rejected", key: "done_reattempt", lang: "hi", reason: "promise_guard" }))).toMatchObject({ tone: "warn", detail: "promise guard; sent the vetted default" });
    const llm = describeStep(ev("decision", { kind: "llm_understood", mode: "llm_first", intents: ["provide_slot"], confidence: 0.92, arbitration: ["slot_from_llm"] }));
    expect(llm?.title).toBe("Model read it as: reschedule");
    expect(llm?.detail).toContain("confidence 92% · arbitration: slot from llm");
  });

  it("labels the sandbox NDR creation so it isn't mistaken for a write-back", () => {
    const [w] = groupWrites([ev("tms_call", { method: "POST", path: "/v1/sandbox/ndr", http_status: 201, idempotency_key: "sbx-1" })]);
    expect(writeHeadline(w)).toMatch(/^demo NDR created in the TMS sandbox/);
  });

  it("reads a call-only write by its HTTP answer instead of leaving it in flight", () => {
    const [ok] = groupWrites([ev("tms_call", { method: "POST", path: "/v1/sandbox/ndr", http_status: 201, idempotency_key: "sbx-2" })]);
    expect(ok.status).toBe("succeeded");
    expect(writeHeadline(ok)).not.toContain("1 write");
    const [bad] = groupWrites([ev("tms_call", { method: "POST", path: "/v1/sandbox/ndr", http_status: 422, idempotency_key: "sbx-3" })]);
    expect(bad.status).toBe("failed");
    const [retrying] = groupWrites([ev("tms_call", { method: "POST", path: "/v1/sandbox/ndr", http_status: 503, idempotency_key: "sbx-4" })]);
    expect(retrying.status).toBe("in_flight");
  });

  it("lets the write-result event decide a real write, whatever the call said", () => {
    const k = "ndr-9-reattempt";
    const call = (status: number) => ev("tms_call", { method: "POST", path: "/v1/shipments/X/reattempt", http_status: status, idempotency_key: k });
    expect(groupWrites([call(200), ev("tms_write_unknown", { idempotency_key: k })])[0].status).toBe("unknown");
    expect(groupWrites([call(200), ev("tms_write", { idempotency_key: k, result: "failed" })])[0].status).toBe("failed");
    expect(groupWrites([call(200), ev("tms_write_deduped", { idempotency_key: k })])[0].status).toBe("deduped");
    expect(groupWrites([call(500), ev("tms_write_failed", { idempotency_key: k, result: "blocked" })])[0].status).toBe("blocked");
  });

  it("still reads the older fixture shape { intent, by }", () => {
    const s = describeStep(ev("decision", { intent: "reattempt", by: "llm", date: "2026-12-26", slot: "evening" }));
    expect(s?.source).toBe("LLM");
    expect(s?.title).toMatch(/^Understood: reschedule/);
  });
});

describe("groupWrites", () => {
  const key = "ndr-3f2a91c0-reattempt";
  it("summarises a 500 then success as one write on attempt 2", () => {
    const [w] = groupWrites([
      ev("tms_call", { method: "POST", path: "/v1/shipments/AWB1/reattempt", http_status: 500, error_code: "INTERNAL_ERROR", attempt: 1, idempotency_key: key }),
      ev("tms_call", { method: "GET", path: "/v1/shipments/AWB1", http_status: 200, idempotency_key: key, note: "verify_after_ambiguous_write" }),
      ev("tms_call", { method: "POST", path: "/v1/shipments/AWB1/reattempt", http_status: 200, attempt: 2, idempotency_key: key }),
      ev("tms_write", { action: "reattempt", idempotency_key: key, result: "succeeded", attempts: 2 }),
    ]);
    expect(w).toMatchObject({ action: "reattempt", status: "succeeded", attempts: 2, retries: 1, saw5xx: true, verifiedByRead: false });
    expect(writeHeadline(w)).toBe("re-attempt · key ndr-3f2a91c0… · attempt 2 after 500 · 1 write");
  });

  it("marks a lost response settled by a read as verified, with no retry", () => {
    const [w] = groupWrites([
      ev("tms_call", { method: "POST", path: "/v1/shipments/AWB1/address", http_status: null, error_code: "timeout", attempt: 1, idempotency_key: key }),
      ev("tms_call", { method: "GET", path: "/v1/shipments/AWB1", http_status: 200, idempotency_key: key, verified_by_read: true }),
      ev("tms_write", { action: "address", idempotency_key: key, result: "succeeded", attempts: 1, verified_by_read: true }),
    ]);
    expect(w).toMatchObject({ status: "succeeded", retries: 0, lostResponse: true, verifiedByRead: true });
    expect(writeHeadline(w)).toContain("response lost, verified by read");
  });

  it("shows a ledger hit as a prevented duplicate with zero new writes", () => {
    const [w] = groupWrites([ev("tms_write_deduped", { action: "reattempt", idempotency_key: key, result: "cached", attempts: 0 })]);
    expect(w.status).toBe("deduped");
    expect(writeHeadline(w)).toContain("duplicate prevented");
  });

  it("keeps writes with different keys apart and ignores calls without a key", () => {
    const groups = groupWrites([
      ev("tms_call", { method: "GET", path: "/v1/pincodes/560034", http_status: 200 }),
      ev("tms_write", { action: "reattempt", idempotency_key: "a" }),
      ev("tms_write", { action: "opt_out", idempotency_key: "b" }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["a", "b"]);
  });
});

describe("activityLine", () => {
  const item = (type: string, payload: Record<string, unknown>): ActivityItem => ({ id: 1, type, conversationId: "cv1", awb: "DLV12344521", customerFirstName: "Priya", brand: "boAt", payload, createdAt: "2026-12-24T10:00:00Z" });
  it("explains verified writes and read-backs in desk language", () => {
    expect(activityLine(item("tms_write", { action: "reattempt", verified_by_read: true }))?.text).toBe("re-attempt written · verified by read after a lost response");
    expect(activityLine(item("decision", { kind: "confirmation_requested", action: { type: "reattempt", date: "2026-12-26", slot: "evening" } }))?.text).toMatch(/^read back re-attempt .* · waiting for yes$/);
    expect(activityLine(item("handoff", { reason: "discount_or_refund_ask" }))).toEqual({ text: "handed to the desk · discount or refund ask", tone: "warn" });
  });
  it("returns null for events the feed skips", () => {
    expect(activityLine(item("message_out", {}))).toBeNull();
  });
});
