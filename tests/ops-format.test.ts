import { describe, expect, it } from "vitest";
import { detectScript, firstName, formatDelta, formatDuration, formatInr, maskPhone, percentile, timeAgo } from "@/lib/ops/format";
import { filtersToSearch, parseQueueFilters, resolveRange } from "@/lib/ops/filters";
import { normaliseReport } from "@/lib/ops/evals";

describe("PII masking", () => {
  it("masks a 10-digit phone to first 2 + last 3", () => {
    expect(maskPhone("9876543521")).toBe("98•••••521");
  });
  it("strips a +91 country code before masking", () => {
    expect(maskPhone("+91 98765 43521")).toBe("98•••••521");
  });
  it("never echoes short or empty numbers", () => {
    expect(maskPhone("12345")).toBe("•••••");
    expect(maskPhone(null)).toBe("—");
  });
  it("shows first names only", () => {
    expect(firstName("Kavya Sharma")).toBe("Kavya");
    expect(firstName("  ")).toBe("Customer");
    expect(firstName(undefined)).toBe("Customer");
  });
});

describe("formatting", () => {
  it("formats durations compactly", () => {
    expect(formatDuration(42)).toBe("42s");
    expect(formatDuration(600)).toBe("10m");
    expect(formatDuration(3900)).toBe("1h 05m");
    expect(formatDuration(90000)).toBe("1d 1h");
    expect(formatDuration(null)).toBe("—");
  });
  it("formats rupees and deltas", () => {
    expect(formatInr(4.5)).toBe("₹4.50");
    expect(formatInr(null)).toBe("—");
    expect(formatDelta(340)).toBe("+340ms");
    expect(formatDelta(2400)).toBe("+2.4s");
  });
  it("computes relative time against a given clock", () => {
    const now = Date.parse("2026-12-24T10:00:00Z");
    expect(timeAgo("2026-12-24T09:59:50Z", now)).toBe("just now");
    expect(timeAgo("2026-12-24T09:50:00Z", now)).toBe("10m ago");
  });
  it("interpolates percentiles", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
  });
  it("detects Indic scripts", () => {
    expect(detectScript("कल शाम")).toBe("devanagari");
    expect(detectScript("நாளை மாலை")).toBe("tamil");
    expect(detectScript("Kal shaam")).toBe("latin");
  });
});

describe("queue filters", () => {
  it("parses known filters and drops invalid enum values", () => {
    const f = parseQueueFilters(new URLSearchParams("status=handed_off&takeover=bogus&view=attention&limit=999&q=DLV1"));
    expect(f.status).toBe("handed_off");
    expect(f.takeover).toBeUndefined();
    expect(f.view).toBe("attention");
    expect(f.limit).toBeUndefined();
    expect(f.q).toBe("DLV1");
  });
  it("round-trips to a query string without empty keys", () => {
    expect(filtersToSearch({ status: "active", brand: undefined, view: "all", q: "" })).toBe("?status=active");
    expect(filtersToSearch({})).toBe("");
  });
  it("resolves time ranges", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    expect(resolveRange("24h", now).from?.toISOString()).toBe("2026-12-23T10:00:00.000Z");
    expect(resolveRange("nonsense", now)).toMatchObject({ range: "all", from: null });
  });
});

describe("eval report normalisation", () => {
  it("accepts object maps with percentages or fractions", () => {
    const r = normaliseReport(
      { overall: { correct: 270, total: 300 }, by_action: { reattempt: 0.95, rto: "80%" }, by_language: { ta: { correct: 40, total: 49 } }, failures: [{ conversation_id: "CONV9", expected: { action: "rto" }, got: "reattempt" }] },
      "eval/report.json",
      "2026-12-24T00:00:00Z",
    );
    expect(r.overall?.accuracy).toBeCloseTo(0.9);
    expect(r.byAction.find((x) => x.key === "rto")?.accuracy).toBeCloseTo(0.8);
    expect(r.byLanguage[0]).toMatchObject({ key: "ta", correct: 40, total: 49 });
    expect(r.failures[0]).toMatchObject({ id: "CONV9", expected: '{"action":"rto"}', got: "reattempt" });
  });
  it("accepts arrays and a bare top-level accuracy", () => {
    const r = normaliseReport({ accuracy: 91, per_language: [{ language: "hi", accuracy: 0.88 }] }, "x", "y");
    expect(r.overall?.accuracy).toBeCloseTo(0.91);
    expect(r.byLanguage[0]).toMatchObject({ key: "hi" });
  });
  it("survives garbage", () => {
    const r = normaliseReport(null, "x", "y");
    expect(r.overall).toBeNull();
    expect(r.failures).toEqual([]);
  });
});
