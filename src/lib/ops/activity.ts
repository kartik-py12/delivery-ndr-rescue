// One line per notable event for the live activity rail. Pure so it renders the same on the
// server and the client and is easy to test.
import { OUTCOME_LABELS, awbTail, displayName, label, type Tone } from "./format";
import { actionWord, describeAction, intentWord, pick, str } from "./turns";
import type { ActivityItem } from "./types";

export interface ActivityLine {
  text: string;
  tone: Tone;
}

const isTrue = (v: unknown) => v === true || v === "true";

export function activityLine(item: ActivityItem): ActivityLine | null {
  const p = item.payload;
  const kind = item.type === "decision" ? str(pick(p, "kind")) : item.type;
  switch (kind) {
    case "ndr_received":
      return { text: `new NDR · ${str(pick(p, "reason", "reason_code")).replace(/_/g, " ").toLowerCase() || "failed delivery"}`, tone: "neutral" };
    case "resolved":
      return { text: label(OUTCOME_LABELS, str(p.outcome)).toLowerCase(), tone: ["reattempt", "address_update", "prepaid"].includes(str(p.outcome)) ? "ok" : str(p.outcome) === "rto" ? "bad" : "neutral" };
    case "handoff":
      return { text: `handed to the desk · ${str(p.reason).replace(/_/g, " ")}`, tone: "warn" };
    case "takeover":
      return { text: `${displayName(str(pick(p, "user", "by")))} took over · bot paused`, tone: "warn" };
    case "release":
      return { text: `${displayName(str(pick(p, "user", "by")))} handed back to the bot`, tone: "accent" };
    case "opt_out":
    case "opted_out":
      return { text: "opted out · STOP honoured", tone: "bad" };
    case "reminder_sent":
      return { text: "reminder sent after silence", tone: "neutral" };
    case "voice_call_started":
      return { text: "escalated to a voice call", tone: "accent" };
    case "confirmation_requested":
      return { text: `read back ${describeAction(p.action)} · waiting for yes`, tone: "accent" };
    case "guard_blocked":
      return { text: "promise guard blocked a reply", tone: "bad" };
    case "no_promise":
      return { text: `declined a ${intentWord("discount_or_refund_ask")}`, tone: "warn" };
    case "language_changed":
      return { text: `switched language to ${str(p.to)}`, tone: "neutral" };
    case "pincode_rejected":
      return { text: `pincode ${str(p.pincode)} rejected · ${str(p.reason).replace(/_/g, " ")}`, tone: "warn" };
    case "closed_abuse":
      return { text: "closed politely after abuse", tone: "bad" };
    case "tms_write": {
      const action = actionWord(str(p.action));
      const attempts = Number(p.attempts ?? 1);
      if (isTrue(pick(p, "verified_by_read", "verifiedByRead"))) return { text: `${action} written · verified by read after a lost response`, tone: "ok" };
      if (isTrue(p.replayed)) return { text: `${action} written · TMS replayed the stored result`, tone: "ok" };
      if (attempts > 1) return { text: `${action} written on attempt ${attempts}`, tone: "ok" };
      return { text: `${action} written to TMS`, tone: "ok" };
    }
    case "tms_write_deduped":
      return { text: `${actionWord(str(p.action))} · duplicate prevented by the ledger`, tone: "accent" };
    case "tms_write_unknown":
      return { text: `${actionWord(str(p.action))} not confirmed yet · retrying with the same key`, tone: "warn" };
    case "tms_write_failed":
      return { text: `${actionWord(str(p.action))} failed · ${str(p.code) || "TMS error"}`, tone: "bad" };
    default:
      return null;
  }
}

export function activitySubject(item: ActivityItem): string {
  return `AWB ${awbTail(item.awb)}`;
}
