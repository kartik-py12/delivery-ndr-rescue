// Plain-words lines for engine decisions on the timeline. The reasoning card folds some decisions
// away (describeStep returns null for them); the full timeline still shows them, so they need a
// readable line too: "Asked to write: re-attempt Sat 26 Dec, evening", never raw JSON. Pure.
import { formatDay, type Tone } from "./format";

type P = Record<string, unknown>;

export interface DecisionLine {
  title: string;
  tone: Tone;
  detail?: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const words = (v: unknown): string => text(v).replace(/[_-]+/g, " ").trim();
const humanize = (k: string): string => {
  const w = words(k.replace(/([a-z])([A-Z])/g, "$1 $2")).toLowerCase();
  return w ? w[0].toUpperCase() + w.slice(1) : "Decision";
};

// Customer text or address lines never belong in a log line.
const PRIVATE_KEYS = new Set(["line1", "line2", "address", "text", "message", "phone", "name", "customer_name", "customerName", "landmark"]);

function dayAndSlot(p: P): string {
  const date = text(p.date);
  const day = /^\d{4}-\d{2}-\d{2}/.test(date) ? formatDay(`${date.slice(0, 10)}T12:00:00+05:30`).replace(",", "") : typeof p.dayOffset === "number" ? `day +${p.dayOffset}` : "";
  return [day, words(p.slot)].filter(Boolean).join(", ");
}

/** A pending action in plain words, without the customer's street line. */
export function actionPhrase(a: unknown): string {
  if (!a || typeof a !== "object") return words(a);
  const p = a as P;
  const type = text(p.type) || text(p.kind);
  switch (type) {
    case "reattempt": {
      const when = dayAndSlot(p);
      return when ? `re-attempt ${when}` : "re-attempt";
    }
    case "address_update":
      return `address update${p.pincode ? ` to pincode ${text(p.pincode)}` : ""}${p.city ? `, ${text(p.city)}` : ""}`;
    case "prepaid":
      return "switch to prepaid";
    case "rto":
      return `return to origin${p.reason ? ` (${words(p.reason)})` : ""}`;
    default:
      return words(type) || "a change";
  }
}

const QUIET_BECAUSE: Record<string, string> = {
  handed_off: "the desk has this conversation",
  done: "the conversation is already closed",
  closed: "the conversation is already closed",
  opted_out: "the customer opted out",
};

function fieldValue(v: unknown): string {
  if (Array.isArray(v)) {
    const items = v.map(text).filter(Boolean);
    return items.length === v.length ? items.slice(0, 5).join(", ") + (items.length > 5 ? "…" : "") : "";
  }
  if (v && typeof v === "object") return "type" in v || "kind" in v ? actionPhrase(v) : "";
  const t = typeof v === "string" ? words(v) : text(v);
  return t.length > 60 ? `${t.slice(0, 59)}…` : t;
}

/** Generic fallback: the humanized kind, with up to three readable fields as detail. */
function generic(kind: string, p: P): DecisionLine {
  const fields = Object.entries(p)
    .filter(([k]) => k !== "kind" && !PRIVATE_KEYS.has(k))
    .map(([k, v]) => [humanize(k).toLowerCase(), fieldValue(v)] as const)
    .filter(([, v]) => v)
    .slice(0, 3)
    .map(([k, v]) => `${k} ${v}`);
  return { title: humanize(kind), tone: "neutral", detail: fields.length ? fields.join(" · ") : undefined };
}

const MODEL_ACTION: Record<string, string> = {
  confirm: "confirm",
  handoff: "hand-off",
  opt_out: "opt-out",
  close: "close",
  none: "reply",
};

/** The conductor's model action in words: "re-attempt Sat 26 Dec, evening", "switch to prepaid", "confirm". */
function modelAction(p: P): string {
  const a = text(p.action);
  if (a.startsWith("propose_")) {
    const type = { propose_reattempt: "reattempt", propose_address: "address_update", propose_prepaid: "prepaid", propose_return: "rto" }[a] ?? a;
    return actionPhrase({ type, date: p.date, slot: p.slot });
  }
  return MODEL_ACTION[a] ?? words(a);
}

/** The conductor's decisions (model action + guard verdict, model fallbacks), or null for other kinds. */
export function conductorLine(p: P): DecisionLine | null {
  switch (text(p.kind)) {
    case "conductor_turn": {
      const verdict = text(p.verdict);
      const meta = [`attempt ${text(p.attempt) || "1"}`, typeof p.ms === "number" ? `${p.ms} ms` : ""].filter(Boolean).join(" · ");
      if (verdict && verdict !== "ok") return { title: `Guard refused the model's ${modelAction(p)}: ${words(verdict)}`, tone: "warn", detail: `sent back to the model once with the reason · ${meta}` };
      const a = text(p.action);
      const title = a.startsWith("propose_") ? `Model proposed: ${modelAction(p)}` : a === "none" ? "Model replied (no change)" : `Model chose: ${modelAction(p)}`;
      return { title, tone: "accent", detail: `guard: ok · ${meta}` };
    }
    case "conductor_fallback_rules":
      return {
        title: `${text(p.reason) === "conductor_error" ? "Conductor failed" : "Model unavailable"}: the rules engine answered this turn`,
        tone: "neutral",
        detail: "nothing was written before the fallback",
      };
    case "conductor_retry_failed":
      return { title: "Model retry failed: said the guard's safe reply", tone: "neutral" };
    case "conductor_retry_skipped":
      return { title: "No time for a second model round on the call: said the guard's safe reply", tone: "neutral" };
    default:
      return null;
  }
}

/** One readable line for a `decision` event payload ({ kind, ...detail }). */
export function describeDecision(p: P): DecisionLine {
  const kind = text(p.kind) || text(p.intent) || text(p.action) || "decision";
  const conductor = conductorLine(p);
  if (conductor) return conductor;
  switch (kind) {
    case "write_requested":
      return { title: `Asked to write: ${actionPhrase(p.action)}`, tone: "accent" };
    case "write_succeeded":
      return { title: `Write confirmed: ${actionPhrase(p.action)}`, tone: "ok" };
    case "write_failed":
      return { title: `Write failed: ${actionPhrase(p.action)}`, tone: "bad", detail: p.code ? `${text(p.code)}${p.permanent === true ? " · permanent" : ""}` : undefined };
    case "handoff":
      return { title: `Handed to the desk: ${words(p.reason) || "needs a person"}`, tone: "warn" };
    case "inbound_ignored":
      return { title: `Bot stayed quiet: ${QUIET_BECAUSE[text(p.phase)] ?? (words(p.phase) || "nothing to answer")}`, tone: "neutral", detail: p.reason ? words(p.reason) : undefined };
    case "pincode_suggested": {
      const pins = Array.isArray(p.candidates) ? p.candidates.map(text).filter(Boolean) : [];
      return { title: `Suggested ${pins.length === 1 ? "a pincode" : "pincodes"}${p.place ? ` for ${text(p.place)}` : ""}${pins.length ? `: ${pins.join(", ")}` : ""}`, tone: "accent" };
    }
    case "reminder_sent":
      return { title: "Sent the one reminder after silence", tone: "neutral" };
    case "confirmation_requested":
      return { title: `Read back and waited for yes: ${actionPhrase(p.action)}`, tone: "accent" };
    case "readback_restated":
      return { title: `Read the same change back again: ${actionPhrase(p.action)}`, tone: "accent" };
    default:
      return generic(kind, p);
  }
}
