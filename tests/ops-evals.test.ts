import { describe, expect, it } from "vitest";
import { parseEvalFile, runLabel } from "@/lib/ops/evals";
import { bucketize } from "@/lib/ops/metrics";

const split = (over: Record<string, unknown> = {}) => ({
  generatedAt: "1970-01-01T00:00:00.000Z",
  mode: "rules",
  understander: "none",
  total: 300,
  actionAccuracy: 1,
  languageAccuracy: 0.98,
  guardViolations: 0,
  passRate: 0.97,
  byAction: { reattempt: { total: 97, actionOk: 95, pass: 94 } },
  byLanguage: { ta: { total: 49, actionOk: 49, pass: 49 } },
  llm: { model: "m", fallbackCalls: 3, turns: 499, estCostInr: 0.1, latencyP50Ms: 420, estimated: true },
  failures: [{ id: "c9", action: "rto", language: "ta", actionOk: false, actionReason: "got reattempt" }],
  ...over,
});

describe("parseEvalFile", () => {
  it("reads dev and held-out splits and skips the legacy top-level copies", () => {
    const f = parseEvalFile(
      { sample: split(), "extra:handwritten-2": split({ total: 64, actionAccuracy: 0.78 }), overall: { correct: 300, total: 300 }, byAction: {}, failures: [], mode: "rules" },
      "eval/report.json",
      "2026-12-24T00:00:00Z",
    );
    expect(f.splits.map((s) => [s.key, s.role])).toEqual([
      ["sample", "dev"],
      ["extra:handwritten-2", "held-out"],
    ]);
    expect(f.splits[1].title).toBe("Held-out · handwritten 2");
    expect(f.splits[0].byAction[0]).toMatchObject({ key: "reattempt", total: 97, actionOk: 95 });
    expect(f.splits[0].byAction[0].accuracy).toBeCloseTo(95 / 97);
    expect(f.splits[0].llm).toMatchObject({ latencyMs: 420, estimated: true });
    expect(f.splits[0].failures[0]).toMatchObject({ id: "c9", language: "ta" });
    // The harness pins its clock to the epoch: treat that as "not recorded".
    expect(f.generatedAt).toBeNull();
  });

  it("labels runs honestly, including stubbed models", () => {
    const f = parseEvalFile({ sample: split({ mode: "llm_first", understander: "stub", variant: "skills" }) }, "x", "y");
    expect(runLabel(f)).toBe("LLM first · stub model · skills prompt");
    expect(runLabel({ mode: "rules", understander: "none", variant: "skills" })).toBe("Rules only");
  });

  it("falls back to the older flat shape and survives garbage", () => {
    expect(parseEvalFile({ overall: { correct: 9, total: 10 }, by_action: { rto: 0.8 } }, "x", "y").splits[0].actionAccuracy).toBeCloseTo(0.9);
    expect(parseEvalFile(null, "x", "y").splits).toEqual([]);
  });
});

describe("bucketize", () => {
  it("puts each value in exactly one half-open bucket", () => {
    const b = bucketize([1, 5, 14.9, 15, 400], [
      { label: "<5", max: 5 },
      { label: "5-15", max: 15 },
      { label: ">15", max: Infinity },
    ]);
    expect(b.map((x) => x.count)).toEqual([1, 2, 2]);
  });
});
