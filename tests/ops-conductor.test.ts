// The conductor's decisions in plain words on the ops timeline and the "AI reasoning" card.
import { describe, expect, it } from "vitest";
import { describeDecision } from "@/lib/ops/decisions";
import { describeStep } from "@/lib/ops/turns";
import type { TimelineEvent } from "@/lib/ops/types";

let id = 0;
const ev = (payload: Record<string, unknown>): TimelineEvent => ({ id: ++id, type: "decision", conversationId: "cv1", payload, createdAt: "2026-12-25T16:16:00Z" });

describe("conductor decisions on the timeline", () => {
  it("the model's action and the guard's verdict, in plain words", () => {
    const ok = describeDecision({ kind: "conductor_turn", attempt: 1, action: "propose_reattempt", date: "2026-12-26", slot: "evening", verdict: "ok", lang: "en", ms: 1200 });
    expect(ok).toMatchObject({ title: "Model proposed: re-attempt Sat 26 Dec, evening", tone: "accent" });
    expect(ok.detail).toMatch(/guard: ok · attempt 1 · 1200 ms/);
    const refused = describeDecision({ kind: "conductor_turn", attempt: 1, action: "confirm", verdict: "not_a_clear_yes", lang: "en", ms: 900 });
    expect(refused).toMatchObject({ title: "Guard refused the model's confirm: not a clear yes", tone: "warn" });
    expect(describeDecision({ kind: "conductor_turn", attempt: 2, action: "none", verdict: "ok" }).title).toBe("Model replied (no change)");
    expect(describeDecision({ kind: "conductor_fallback_rules", reason: "model_unavailable" })).toMatchObject({ title: "Model unavailable: the rules engine answered this turn", tone: "neutral" });
  });

  it("the reasoning card shows them, marked as the model's", () => {
    const step = describeStep(ev({ kind: "conductor_turn", attempt: 1, action: "propose_reattempt", date: "2026-12-26", slot: "evening", verdict: "ok", ms: 1200 }));
    expect(step).toMatchObject({ title: "Model proposed: re-attempt Sat 26 Dec, evening", source: "LLM" });
    expect(describeStep(ev({ kind: "conductor_turn", attempt: 1, action: "confirm", verdict: "readback_not_live" }))?.title).toBe("Guard refused the model's confirm: readback not live");
    expect(describeStep(ev({ kind: "conductor_fallback_rules", reason: "conductor_error" }))?.title).toBe("Conductor failed: the rules engine answered this turn");
    expect(describeStep(ev({ kind: "conductor_retry_failed" }))?.title).toMatch(/retry failed/);
    expect(describeStep(ev({ kind: "conductor_retry_skipped", ms: 2600 }))?.title).toMatch(/No time for a second model round/);
    expect(describeStep(ev({ kind: "readback_restated", action: { type: "reattempt", date: "2026-12-26", slot: "evening" } }))?.title).toBe("Read the same change back again");
  });
});
