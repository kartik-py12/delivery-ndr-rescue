// Engine fixes found by the messy persona scripts (src/lib/eval/persona-scripts.ts, section "Messy
// real-world callers", 25 Dec 2026): how real Indian customers talk, not happy paths. Each test failed
// before its fix. Offline: fixed clocks, fake TMS, no network.
import { describe, expect, it } from "vitest";
import { MON_10, makeCtx, makePorts, run } from "./agent.helpers";

const types = (r: { decisions: { type: string }[] }) => r.decisions.map((d) => d.type);

describe("the read-back a yes answers is on the record", () => {
  it("a read-back said again (after a side question) is recorded as readback_restated with its action", async () => {
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: MON_10 }), ["Tomorrow evening", "Which order is this?"]);
    expect(r.state.phase).toBe("awaiting_confirmation");
    const d = r.last.decisions.find((x) => x.type === "readback_restated");
    expect(d?.detail.action).toEqual(r.state.pending);
    expect(types(r.last)).not.toContain("confirmation_requested");
  });
});
