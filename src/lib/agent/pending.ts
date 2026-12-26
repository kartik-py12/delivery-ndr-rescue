// A proposed re-attempt stores its date and, for wording, how many days away it was. Conversations
// outlive midnight, so the distance is worked out again from the date whenever a conversation is
// loaded: otherwise "tomorrow" said at 23:50 is read back at 00:10 as the wrong calendar day.

import { dayInfo, isBookable } from "./time";
import type { AgentState } from "./types";

/** The state with its pending day measured from `now`. A day or slot that has passed is dropped and asked for again. */
export function refreshPending(state: AgentState, now: Date): AgentState {
  const p = state?.pending;
  if (p?.type !== "reattempt") return state;
  const days = (Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${dayInfo(now, 0).iso}T00:00:00Z`)) / 86_400_000;
  if (!Number.isInteger(days)) return state;
  const waiting = state.phase === "awaiting_confirmation" || state.phase === "collecting";
  if (!state.writeDone && waiting && !isBookable(now, days, p.slot)) {
    return { ...state, pending: undefined, readBackLive: false, phase: "collecting", openQuestion: "slot" };
  }
  return days === p.dayOffset ? state : { ...state, pending: { ...p, dayOffset: days } };
}
