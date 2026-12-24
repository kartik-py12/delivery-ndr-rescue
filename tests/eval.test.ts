import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadJsonl, runConversation, runEval, type ConvRecord } from "@/lib/eval/runner";

const root = path.resolve(__dirname, "..");

describe("eval harness", () => {
  it("scores all 300 sample conversations at 100% on actions, language and guard", async () => {
    const records = loadJsonl(path.join(root, "data/sample_conversations.jsonl"));
    expect(records).toHaveLength(300);
    const report = await runEval(records);
    const failures = report.failures.map((f) => `${f.id}: ${f.actionReason} ${f.langOk === false ? f.langReason : ""}`);
    expect(failures).toEqual([]);
    expect(report.actionAccuracy).toBe(1);
    expect(report.languageAccuracy).toBe(1);
    expect(report.guardViolations).toBe(0);
  });

  it("scores the first hand-written harder set at 100% with rules alone", async () => {
    const records = loadJsonl(path.join(root, "data/extra_conversations.jsonl")).filter((r) => r.source === "handwritten");
    expect(records.length).toBeGreaterThanOrEqual(80);
    const report = await runEval(records);
    expect(report.failures.map((f) => `${f.id}: ${f.actionReason} ${f.langReason}`)).toEqual([]);
  });

  it("llm_first with the stub understander keeps all 300 samples at 100% (the LLM path loses nothing)", async () => {
    const records = loadJsonl(path.join(root, "data/sample_conversations.jsonl"));
    const report = await runEval(records, { mode: "llm_first", understander: "stub" });
    expect(report.failures.map((f) => `${f.id}: ${f.actionReason} ${f.langOk === false ? f.langReason : ""}`)).toEqual([]);
    expect(report.llm.calls).toBeGreaterThan(400);
    expect(report.llm.estimated).toBe(true);
  });

  it("handwritten-2 (phrasing the rules miss): a correct model reading reaches every gold outcome", async () => {
    const records = loadJsonl(path.join(root, "data/extra_conversations.jsonl")).filter((r) => r.source === "handwritten-2");
    expect(records.length).toBeGreaterThanOrEqual(60);
    expect(records.every((r) => r.turn_parses?.length === r.customer_turns.length)).toBe(true);
    const stub = await runEval(records, { mode: "llm_first", understander: "stub" });
    expect(stub.failures.map((f) => `${f.id}: ${f.actionReason} ${f.langOk === false ? f.langReason : ""}`)).toEqual([]);
    // Measured, not a target: the rules alone miss a good share of this set.
    const rules = await runEval(records, { mode: "rules" });
    expect(rules.passRate).toBeLessThan(stub.passRate);
  });

  it("modes and stats: rules makes no LLM call, a null understander counts calls and falls back", async () => {
    const rec: ConvRecord = { conversation_id: "X9", reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", city: "Mumbai", brand: "Snitch", customer_turns: ["tomorrow evening", "yes"], gold: { action: "reattempt", day_offset: 1, slot: "evening" } };
    const rules = await runConversation(rec, { mode: "rules" });
    expect(rules.llm.calls).toBe(0);
    const nul = await runConversation(rec, { mode: "llm_first", understander: "null" });
    expect(nul.pass).toBe(true);
    expect(nul.llm.calls).toBe(2);
    expect(nul.llm.failures).toBe(2);
    expect(nul.arbitration).toEqual(["fallback_unavailable", "fallback_unavailable"]);
    const hybrid = await runConversation(rec, { mode: "hybrid", understander: "null" });
    expect(hybrid.llm.calls).toBe(0); // rules were sure on both turns
  });

  // Positive controls: the scorer must catch a wrong outcome, or a 100% means nothing.
  it("fails a conversation whose gold disagrees with what was written", async () => {
    const base: ConvRecord = { conversation_id: "X1", reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", city: "Mumbai", brand: "Snitch", customer_turns: ["tomorrow evening", "yes"], gold: { action: "reattempt", day_offset: 2, slot: "evening" } };
    expect((await runConversation(base)).actionOk).toBe(false);
    expect((await runConversation({ ...base, gold: { action: "reattempt", day_offset: 1, slot: "evening" } })).actionOk).toBe(true);
    expect((await runConversation({ ...base, gold: { action: "redirect" } })).actionOk).toBe(false);
    expect((await runConversation({ ...base, customer_turns: ["tomorrow evening"], gold: { action: "reattempt", day_offset: 1, slot: "evening" } })).actionOk).toBe(false);
  });

  it("flags a reply in the wrong language", async () => {
    const rec: ConvRecord = { conversation_id: "X2", reason_code: "CUSTOMER_NOT_REACHABLE", language: "ta", city: "Chennai", brand: "Snitch", customer_turns: ["tomorrow evening please", "yes"], gold: { action: "reattempt", day_offset: 1, slot: "evening" } };
    const r = await runConversation(rec);
    expect(r.actionOk).toBe(true);
    expect(r.langOk).toBe(false);
    expect(r.pass).toBe(false);
  });

  it("requires the must-reject pincode to be rejected and never written", async () => {
    const rec: ConvRecord = { conversation_id: "X3", reason_code: "ADDRESS_ISSUE", language: "en", city: "Mumbai", brand: "Snitch", customer_turns: ["Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 400021", "yes"], gold: { action: "address_update", line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", pincode: "400021", must_reject_pincode: "40002" } };
    expect((await runConversation(rec)).actionOk).toBe(false);
  });
});
