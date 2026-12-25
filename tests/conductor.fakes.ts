// A minimal stand-in for guard.ts (built in parallel by another helper) with the same signatures and
// the rules the turn loop relies on. Not a test file itself.
import type { GuardContext, GuardVerdict, ModelAction } from "@/lib/agent/conductor/contract";
import type { ConductorGuard } from "@/lib/agent/conductor/conductor";
import type { PendingAction } from "@/lib/agent/types";
import { fakeBookable } from "./conductor.helpers";

const YES = /^\s*(yes|haan|ha|ji|ok|okay|sure|correct|kar do|कर दो|हाँ|हां|சரி|ஆமா|ஆமாம்)(?![\p{L}\p{M}])/iu;
const NOT_YES = /\?|\b(no|not|nahi|mat)\b/i;

/** A minimal stand-in for guard.ts with the same signatures and the rules the turn loop relies on. */
export function fakeGuard(over: Partial<ConductorGuard> = {}): ConductorGuard & { calls: { action: ModelAction; raw: string }[] } {
  const calls: { action: ModelAction; raw: string }[] = [];
  const g: ConductorGuard & { calls: typeof calls } = {
    calls,
    asksQuestion: (raw) => /\?/.test(raw),
    bookableDays: (x) => fakeBookable(x.ctx),
    async checkAction(gc: GuardContext, action: ModelAction, ports): Promise<GuardVerdict> {
      calls.push({ action, raw: gc.raw });
      const refuse = (code: Extract<GuardVerdict, { ok: false }>["code"], feedback: string): GuardVerdict => ({ ok: false, code, feedback, fallback: `FALLBACK(${code})` });
      switch (action.kind) {
        case "propose_reattempt": {
          const day = gc.bookable.find((d) => d.date === action.date);
          if (!day) return refuse("not_bookable", `${action.date} is not bookable`);
          if (!day.slots.includes(action.slot)) return refuse("slot_passed", `${action.slot} is not open on ${action.date}`);
          if (gc.state.writeDone) return refuse("already_written", "already booked");
          return { ok: true, pending: { type: "reattempt", date: action.date, slot: action.slot, dayOffset: day.offset } };
        }
        case "propose_address": {
          if (!action.line1 || !action.city || !/^\d{6}$/.test(action.pincode)) return refuse("address_incomplete", "address incomplete");
          const pin = await ports.checkPincode(action.pincode);
          if (!pin?.serviceable) return refuse("pincode_not_serviceable", "not serviceable");
          return { ok: true, pending: { type: "address_update", line1: action.line1, landmark: action.landmark, city: action.city, pincode: action.pincode } };
        }
        case "propose_prepaid":
          return { ok: true, pending: { type: "prepaid" } };
        case "propose_return":
          return { ok: true, pending: { type: "rto", reason: action.reason } };
        case "confirm":
          if (gc.state.writeDone) return refuse("already_written", "already booked");
          if (!gc.state.pending) return refuse("no_pending", "nothing to confirm");
          if (!gc.state.readBackLive) return refuse("readback_not_live", "read it back first");
          if (/\b(wait|ruko)\b/i.test(gc.raw)) return refuse("hesitation", "they hesitated");
          if (!YES.test(gc.raw) || NOT_YES.test(gc.raw)) return refuse("not_a_clear_yes", "not a clear yes");
          return { ok: true };
        default:
          return { ok: true };
      }
    },
    checkReply(_gc, reply, _lang, opts) {
      if (!reply.trim()) return { ok: false, code: "reply_empty", feedback: "empty reply", fallback: "FALLBACK(reply_empty)" };
      if (/refund|discount/i.test(reply)) return { ok: false, code: "promise_in_reply", feedback: "no promises", fallback: "FALLBACK(promise_in_reply)" };
      if (opts.proposed && opts.proposed.type === "reattempt" && !/(day|दिन|शनिवार|सोमवार|kal|சனி)/i.test(reply)) return { ok: true, reply: `${reply} ${readBack(opts.proposed)}` };
      return { ok: true, reply };
    },
    forcedAction(gc) {
      if (/^\s*stop\s*$/i.test(gc.raw)) return { kind: "opt_out" };
      if (/legal notice/i.test(gc.raw)) return { kind: "handoff", reason: "blocked_phrase" };
      return null;
    },
    readBackText: (_x, p) => readBack(p),
    ...over,
  };
  return g;
}

export function readBack(p: PendingAction): string {
  return `READBACK(${p.type}${p.type === "reattempt" ? ` ${p.date} ${p.slot}` : ""})`;
}

