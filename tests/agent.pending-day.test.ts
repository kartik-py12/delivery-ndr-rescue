// A booking proposed before midnight is read back and booked with the right day after it.
import { describe, expect, it } from "vitest";
import { refreshPending } from "@/lib/agent/pending";
import { yesWithSideQuestion } from "@/lib/agent/conductor/guard";
import type { AgentState } from "@/lib/agent/types";

const state = (over: Partial<AgentState> = {}) =>
  ({ version: 1, phase: "awaiting_confirmation", lang: "en", openQuestion: "confirm", readBackLive: true, writeDone: false,
    pending: { type: "reattempt", date: "2026-12-28", slot: "evening", dayOffset: 2 }, ...over }) as AgentState;
const off = (s: AgentState) => (s.pending as { dayOffset: number } | undefined)?.dayOffset;

describe("refreshPending", () => {
  it("measures the day from the date, not from when it was said", () => {
    expect(off(refreshPending(state(), new Date("2026-12-26T18:20:00Z")))).toBe(2); // 23:50 IST Sat
    expect(off(refreshPending(state(), new Date("2026-12-26T18:40:00Z")))).toBe(1); // 00:10 IST Sun
    expect(off(refreshPending(state(), new Date("2026-12-28T04:00:00Z")))).toBe(0);
  });
  it("drops a day or slot that has passed, so a late yes can't book it", () => {
    for (const now of ["2026-12-28T15:00:00Z", "2026-12-29T04:00:00Z"]) {
      const s = refreshPending(state(), new Date(now));
      expect(s.pending).toBeUndefined();
      expect([s.phase, s.openQuestion, s.readBackLive]).toEqual(["collecting", "slot", false]);
    }
  });
  it("keeps a finished booking and other changes as they are", () => {
    expect(refreshPending(state({ writeDone: true, phase: "done" }), new Date("2026-12-29T04:00:00Z")).pending).toMatchObject({ date: "2026-12-28", dayOffset: -1 });
    const pay = state({ pending: { type: "prepaid" } });
    expect(refreshPending(pay, new Date())).toBe(pay);
  });
});

describe("yesWithSideQuestion: the model said yes, the message also asks something", () => {
  it.each(["Yes. Book it. Can I pay by UPI?", "Yeah sure go ahead, what time will he come?", "हाँ ठीक है भेज दो, UPI चलेगा ना?", "Yes. What time will he come?"])("%s stands", (t) => {
    expect(yesWithSideQuestion(t)).toBe(true);
  });
  it.each(["ok?", "Okay. Hello?", "Okay. What is this about?", "Yes. Can it be morning instead?", "Yes, can you come on Monday?", "Sure. Will it come by 3?", "Yes. If I am not home?", "Yes. Not at the old address?", "Yes. Actually no, why?", "What?", "Continue, please"])("%s does not", (t) => {
    expect(yesWithSideQuestion(t)).toBe(false);
  });
});
