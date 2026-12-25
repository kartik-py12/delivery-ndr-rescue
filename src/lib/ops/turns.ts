// Turns the raw per-shipment event log into what a desk agent reads: one "reasoning card" per
// customer turn (what the agent understood, what it checked, what it wrote to the TMS) and one
// write-back summary per Idempotency-Key. Pure, so the console, judge mode and tests share it.
import type { TimelineEvent } from "./types";
import { LANGUAGE_NAMES, OUTCOME_LABELS, REASON_LABELS, formatDay, label, type Tone } from "./format";
import { conductorLine } from "./decisions";

type P = Record<string, unknown>;

export const str = (v: unknown): string =>
  v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
export const pick = (p: P, ...keys: string[]): unknown => {
  for (const k of keys) if (p[k] !== undefined && p[k] !== null && p[k] !== "") return p[k];
  return undefined;
};
const isTrue = (v: unknown) => v === true || v === "true";

export const WRITE_EVENT_TYPES = new Set(["tms_call", "tms_write", "tms_write_deduped", "tms_write_failed", "tms_write_unknown", "write_deduped", "duplicate_prevented"]);
const DEDUP_TYPES = new Set(["tms_write_deduped", "write_deduped", "duplicate_prevented"]);

export function idemKey(e: TimelineEvent): string | null {
  return str(pick(e.payload, "idempotency_key", "idempotencyKey")) || null;
}

export function httpStatus(p: P): number | null {
  const raw = pick(p, "http_status", "httpStatus", "status");
  return raw !== undefined && /^\d{3}$/.test(str(raw)) ? Number(raw) : null;
}

// ------------------------------------------------------------------ write-back groups

export type WriteStatus = "succeeded" | "failed" | "unknown" | "deduped" | "blocked" | "in_flight";

export interface WriteGroup {
  key: string;
  action: string;
  events: TimelineEvent[];
  calls: TimelineEvent[];
  status: WriteStatus;
  /** POST attempts sent to the TMS (reads used for verification are not attempts). */
  attempts: number;
  retries: number;
  saw429: boolean;
  saw5xx: boolean;
  lostResponse: boolean;
  replayed: boolean;
  verifiedByRead: boolean;
  deduped: boolean;
  /** Why the last retry happened, for "attempt 2 after 500". */
  retryCause: string | null;
  startedAt: string;
  endedAt: string;
}

function callFailure(p: P): string | null {
  const code = httpStatus(p);
  if (code === 429) return "429";
  if (code !== null && code >= 500) return String(code);
  if (code === null) {
    const err = str(pick(p, "error_code", "errorCode", "error")).toLowerCase();
    return err.includes("timeout") ? "lost response" : err ? "dropped connection" : "no response";
  }
  return null;
}

/** Groups every TMS call and write result that shares an Idempotency-Key, in first-seen order. */
export function groupWrites(events: TimelineEvent[]): WriteGroup[] {
  const byKey = new Map<string, TimelineEvent[]>();
  for (const e of events) {
    if (!WRITE_EVENT_TYPES.has(e.type)) continue;
    const key = idemKey(e);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(e);
    byKey.set(key, list);
  }
  return [...byKey.entries()].map(([key, evs]) => summariseWrite(key, evs));
}

export function summariseWrite(key: string, evs: TimelineEvent[]): WriteGroup {
  const calls = evs.filter((e) => e.type === "tms_call");
  const posts = calls.filter((c) => str(pick(c.payload, "method")).toUpperCase() !== "GET");
  const result = [...evs].reverse().find((e) => e.type !== "tms_call");
  const rp = result?.payload ?? {};
  const resultWord = str(pick(rp, "result", "status"));
  const deduped = evs.some((e) => DEDUP_TYPES.has(e.type)) || resultWord === "cached";
  let status: WriteStatus = "in_flight";
  if (result) {
    if (result.type === "tms_write") status = resultWord === "failed" ? "failed" : "succeeded";
    else if (DEDUP_TYPES.has(result.type)) status = "deduped";
    else if (result.type === "tms_write_unknown") status = "unknown";
    else if (result.type === "tms_write_failed") status = resultWord === "blocked" ? "blocked" : "failed";
  } else if (posts.length) {
    // Call-only writes (the sandbox NDR creation) never get a write-result event; the last POST's
    // HTTP answer is the outcome. 429/5xx/no response may still be retried, so those stay in flight.
    const code = httpStatus(posts[posts.length - 1].payload);
    if (code !== null && code >= 200 && code < 300) status = "succeeded";
    else if (code !== null && code >= 400 && code < 500 && code !== 429) status = "failed";
  }
  const failures = posts.map((c) => callFailure(c.payload)).filter((x): x is string => !!x);
  const attempts = posts.length || Number(pick(rp, "attempts") ?? 0) || 0;
  const firstPath = str(pick(calls[0]?.payload ?? {}, "path"));
  const action =
    (firstPath.includes("/sandbox/") ? "sandbox_ndr" : "") ||
    str(pick(rp, "action")) ||
    str(pick(calls[0]?.payload ?? {}, "action")) ||
    // Fall back to the path's last segment: /v1/shipments/X/reattempt -> reattempt.
    (str(pick(posts[0]?.payload ?? {}, "path")).split("/").pop() ?? "") ||
    "write";
  return {
    key,
    action: action.replace(/-/g, "_"),
    events: evs,
    calls,
    status,
    attempts,
    retries: Math.max(0, posts.length - 1),
    saw429: failures.includes("429"),
    saw5xx: failures.some((f) => /^5\d\d$/.test(f)),
    lostResponse: failures.some((f) => f === "lost response" || f === "dropped connection" || f === "no response"),
    replayed: evs.some((e) => isTrue(pick(e.payload, "replayed"))),
    verifiedByRead: evs.some((e) => isTrue(pick(e.payload, "verified_by_read", "verifiedByRead"))),
    deduped,
    retryCause: posts.length > 1 ? failures[failures.length - 1] ?? failures[0] ?? null : failures[0] ?? null,
    startedAt: evs[0].createdAt,
    endedAt: evs[evs.length - 1].createdAt,
  };
}

const ACTION_WORDS: Record<string, string> = {
  reattempt: "re-attempt",
  address: "address update",
  address_update: "address update",
  payment_mode: "switch to prepaid",
  prepaid: "switch to prepaid",
  rto: "return to origin",
  opt_out: "opt-out",
  sandbox_ndr: "demo NDR created in the TMS sandbox",
};
export const actionWord = (a: string) => ACTION_WORDS[a] ?? a.replace(/_/g, " ");

/** "Re-attempt · key ndr-3f2a… · attempt 2 after 500 · verified by read · 1 write". */
export function writeHeadline(w: WriteGroup): string {
  const parts = [actionWord(w.action), `key ${shortKey(w.key)}`];
  if (w.retries > 0 && w.retryCause) parts.push(`attempt ${w.attempts} after ${w.retryCause}`);
  else if (w.attempts > 1) parts.push(`${w.attempts} attempts`);
  if (w.saw429 && w.retryCause !== "429") parts.push("waited out a 429");
  if (w.lostResponse && w.verifiedByRead) parts.push("response lost, verified by read");
  else if (w.verifiedByRead) parts.push("verified by read");
  if (w.replayed) parts.push("TMS replayed stored result");
  if (w.deduped) parts.push("duplicate prevented");
  // The sandbox NDR is a demo fixture, not a write-back to a shipment: its action word says it all.
  if (w.status === "succeeded" && w.action !== "sandbox_ndr") parts.push(w.deduped ? "0 new writes" : "1 write");
  if (w.status === "unknown") parts.push("not confirmed yet, retried in background with the same key");
  if (w.status === "failed" || w.status === "blocked") parts.push(w.status);
  return parts.join(" · ");
}

export function shortKey(key: string): string {
  return key.length > 14 ? `${key.slice(0, 12)}…` : key;
}

// ------------------------------------------------------------------ reasoning steps

const INTENT_WORDS: Record<string, string> = {
  provide_slot: "reschedule",
  provide_address: "new address",
  provide_pincode: "pincode",
  confirm_yes: "yes",
  confirm_no: "no",
  want_prepaid: "pay online",
  refuse: "refuse",
  never_ordered: "never ordered",
  return: "return",
  accept_delivery: "still wants it",
  opt_out: "STOP",
  abuse: "abusive message",
  off_topic: "off-topic",
  discount_or_refund_ask: "discount / refund ask",
  ask_bot: "asked if it's a bot",
  ask_human: "asked for a person",
  status_question: "where is my order",
  greeting: "greeting",
  thanks: "thanks",
  unclear: "unclear",
  reattempt: "reschedule",
  address_update: "new address",
  prepaid: "pay online",
  rto: "return",
  refund_or_discount_request: "discount / refund ask",
};
export const intentWord = (i: string) => INTENT_WORDS[i] ?? i.replace(/_/g, " ");

const SLOT_WORDS: Record<string, string> = { morning: "morning", afternoon: "afternoon", evening: "evening" };

function dayPhrase(p: P): string {
  const date = str(pick(p, "date"));
  const off = pick(p, "dayOffset", "day_offset");
  const slot = str(pick(p, "slot"));
  const day = date ? formatDay(`${date.slice(0, 10)}T12:00:00+05:30`) : off !== undefined ? `day +${str(off)}` : "";
  return [day, SLOT_WORDS[slot] ?? slot].filter(Boolean).join(" · ");
}

/** A pending action from a decision payload, described without customer text (address lines stay out). */
export function describeAction(a: unknown): string {
  if (!a || typeof a !== "object") return str(a);
  const p = a as P;
  const type = str(pick(p, "type", "kind"));
  if (type === "reattempt") return `re-attempt ${dayPhrase(p)}`.trim();
  if (type === "address_update") return `address update · pincode ${str(p.pincode) || "—"}${p.city ? ` · ${str(p.city)}` : ""}`;
  if (type === "prepaid") return "switch to prepaid (TMS sends the link)";
  if (type === "rto") return `return to origin · ${str(p.reason).replace(/_/g, " ") || "customer request"}`;
  return actionWord(type);
}

export interface ReasoningStep {
  id: number;
  kind: string;
  tone: Tone;
  title: string;
  detail?: string;
  source?: "rules" | "LLM";
}

// Display order inside a card follows the agent's reasoning, not insertion order (decisions are
// flushed after the TMS calls they caused).
const ORDER: Record<string, number> = {
  conversation_started: 0,
  language_changed: 1,
  understood: 2,
  llm_understood: 2,
  llm_unavailable: 3,
  llm_fallback_rules: 3,
  conductor_fallback_rules: 3,
  conductor_turn: 4,
  conductor_retry_failed: 5,
  conductor_retry_skipped: 5,
  blocked_phrase: 4,
  prepaid_deferred: 6,
  template_override_used: 8,
  template_override_rejected: 8,
  disclosed_automation: 3,
  guard_blocked: 4,
  pincode_checked: 5,
  pincode_rejected: 5,
  slot_proposed: 6,
  slot_rejected: 6,
  address_proposed: 6,
  refusal_check: 6,
  no_promise: 6,
  redirected: 6,
  unclear: 6,
  action_not_allowed: 6,
  confirmation_requested: 7,
  write_failed: 9,
  opted_out: 10,
  closed_abuse: 10,
  handoff: 10,
  reminder_sent: 10,
  resolved: 11,
};

function decisionKind(e: TimelineEvent): string {
  if (e.type !== "decision") return e.type;
  return str(pick(e.payload, "kind")) || str(pick(e.payload, "intent", "action")) || "decision";
}

/** One readable line per decision or notable event. Returns null for events the card folds away. */
export function describeStep(e: TimelineEvent, lang?: string | null): ReasoningStep | null {
  const p = e.payload;
  const kind = decisionKind(e);
  const base = { id: e.id, kind };
  // Legacy fixture shape: { intent, by }.
  if (e.type === "decision" && !p.kind && p.intent) {
    const src = str(p.by) === "llm" ? "LLM" : "rules";
    return { ...base, kind: "understood", tone: "accent", title: `Understood: ${intentWord(str(p.intent))}${dayPhrase(p) ? ` · ${dayPhrase(p)}` : ""}`, source: src };
  }
  switch (kind) {
    case "conversation_started":
      if (e.type !== "decision") return null;
      return {
        ...base,
        tone: "neutral",
        title: `Opened for ${label(REASON_LABELS, str(p.reason)).toLowerCase()} in ${LANGUAGE_NAMES[str(p.lang)] ?? (str(p.lang) || "the customer's language")}`,
        detail: p.openQuestion ? `asked about: ${str(p.openQuestion).replace(/_/g, " ")}` : undefined,
      };
    case "understood": {
      const intents = Array.isArray(p.intents) ? (p.intents as unknown[]).map((i) => intentWord(str(i))) : [];
      const l = str(p.lang) || lang || "";
      return { ...base, tone: "accent", title: `Understood: ${intents.length ? intents.join(" + ") : "nothing actionable"}${l ? ` · ${LANGUAGE_NAMES[l] ?? l}` : ""}`, source: "rules" };
    }
    case "llm_understood": {
      const intents = Array.isArray(p.intents) ? (p.intents as unknown[]).map((i) => intentWord(str(i))) : p.intent ? [intentWord(str(p.intent))] : [];
      const day = dayPhrase({ dayOffset: p.dayOffset, slot: p.slot });
      const conf = typeof p.confidence === "number" ? ` · confidence ${Math.round(p.confidence * 100)}%` : "";
      const notes = Array.isArray(p.arbitration) && p.arbitration.length ? ` · arbitration: ${(p.arbitration as unknown[]).map((n) => str(n).replace(/_/g, " ")).join(", ")}` : "";
      return {
        ...base,
        tone: "accent",
        title: `Model read it as: ${intents.join(" + ") || "nothing actionable"}${day ? ` · ${day}` : ""}${p.weekday ? ` · ${str(p.weekday)}` : ""}`,
        detail: `masked text only${conf}${notes}; facts and actions stay with code`,
        source: "LLM",
      };
    }
    case "conductor_turn":
    case "conductor_fallback_rules":
    case "conductor_retry_failed":
    case "conductor_retry_skipped": {
      const line = conductorLine({ ...p, kind });
      return line ? { ...base, ...line, ...(kind === "conductor_turn" ? { source: "LLM" as const } : {}) } : null;
    }
    case "readback_restated":
      return { ...base, tone: "accent", title: "Read the same change back again", detail: describeAction(p.action) };
    case "reply_composed":
      return { ...base, tone: "accent", title: "Reply worded by the model", detail: `checked against the template: same dates, amounts and links, no promises · ${typeof p.ms === "number" ? `${p.ms} ms` : ""}`, source: "LLM" };
    case "reply_template_kept":
      return { ...base, tone: "neutral", title: "Sent the fixed reply", detail: `the model's wording was not used (${str(p.reason).replace(/_/g, " ")})` };
    case "hedge_wait":
      return { ...base, tone: "neutral", title: "Customer hasn't decided: gave them time, nothing written", detail: p.pending ? `still waiting for a yes on ${str(p.pending).replace(/_/g, " ")}` : undefined };
    case "write_blocked_hedge":
      return { ...base, tone: "warn", title: "Write blocked: the customer hedged this turn", detail: "a write needs a clear yes" };
    case "complaint_acknowledged":
      return { ...base, tone: "neutral", title: "Complaint acknowledged with an apology", detail: "no blame, no promise" };
    case "order_info_given":
      return { ...base, tone: "neutral", title: "Answered from the shipment: product, amount, AWB" };
    case "llm_fallback_rules":
      return { ...base, tone: "neutral", title: `Model ${str(p.reason) === "timeout" ? "timed out" : "unavailable"}; the rules' reading stands`, detail: "no free-form text is ever sent" };
    case "blocked_phrase":
      return { ...base, tone: "warn", title: "Matched one of the brand's blocked phrases", detail: "routed to a person before any model call" };
    case "prepaid_deferred":
      return { ...base, tone: "neutral", title: "Address first; prepaid offered after it's fixed", detail: "one write per conversation" };
    case "template_override_used":
      return { ...base, tone: "neutral", title: `Used the brand's wording for ${str(p.key).replace(/_/g, " ")}`, detail: `${LANGUAGE_NAMES[str(p.lang)] ?? str(p.lang)} override from brand rules` };
    case "template_override_rejected":
      return { ...base, tone: "warn", title: `Ignored the brand's wording for ${str(p.key).replace(/_/g, " ")}`, detail: `${str(p.reason).replace(/_/g, " ")}; sent the vetted default` };
    case "resumed_after_no_reply":
      return { ...base, tone: "neutral", title: "Customer came back after the hand-off; picked up again" };
    case "llm_unavailable":
      return { ...base, tone: "neutral", title: "Model unavailable; rules answered", detail: "no free-form text is ever sent" };
    case "language_changed":
      return { ...base, tone: "accent", title: `Switched language: ${LANGUAGE_NAMES[str(p.from)] ?? str(p.from)} → ${LANGUAGE_NAMES[str(p.to)] ?? str(p.to)}` };
    case "guard_blocked":
      return { ...base, tone: "bad", title: "Promise guard blocked a reply", detail: Array.isArray(p.matches) ? `matched: ${(p.matches as unknown[]).map(str).join(", ")}` : undefined };
    case "pincode_checked": {
      // From the port (valid/serviceable) or the engine decision (result).
      const r = (p.result && typeof p.result === "object" ? p.result : p) as P;
      const ok = isTrue(r.valid) && isTrue(r.serviceable);
      if (e.type === "decision" && p.result === "unavailable") return { ...base, tone: "warn", title: `Pincode ${str(p.pincode)}: TMS check unavailable` };
      return { ...base, tone: ok ? "ok" : "warn", title: `Pincode ${str(p.pincode)} ${ok ? "is valid and serviceable" : isTrue(r.valid) ? "is valid but not serviceable" : "is not a valid pincode"}`, detail: "checked against the TMS" };
    }
    case "pincode_rejected":
      return { ...base, tone: "warn", title: `Rejected pincode ${str(p.pincode)}: ${str(p.reason).replace(/_/g, " ")}`, detail: "asked the customer again" };
    case "slot_proposed":
      return { ...base, tone: "accent", title: `Slot within TMS limits: ${dayPhrase(p)}` };
    case "slot_rejected":
      return { ...base, tone: "warn", title: `Requested day not allowed: ${str(p.problem).replace(/_/g, " ")}`, detail: p.suggestion ? `offered the nearest allowed option instead` : undefined };
    case "address_proposed":
      return { ...base, tone: "accent", title: `Address assembled · pincode ${str(p.pincode)}${p.landmark ? " · with landmark" : ""}`, detail: "street line kept out of logs" };
    case "refusal_check":
      return { ...base, tone: "neutral", title: "One gentle check before a return", detail: str(p.kind).replace(/_/g, " ") };
    case "no_promise":
      return { ...base, tone: "warn", title: "Declined a refund / discount ask: no promises", detail: p.count ? `ask #${str(p.count)} in this chat` : undefined };
    case "redirected":
      return { ...base, tone: "neutral", title: "Off-topic; steered back to the delivery", detail: p.count ? `${str(p.count)} in a row` : undefined };
    case "unclear":
      return { ...base, tone: "neutral", title: "Couldn't read that; asked again", detail: p.count ? `${str(p.count)} in a row` : undefined };
    case "action_not_allowed":
      return { ...base, tone: "neutral", title: `Brand rules don't allow ${actionWord(str(p.action))}`, detail: "offered an allowed fix" };
    case "disclosed_automation":
      return { ...base, tone: "neutral", title: "Said plainly it's an automated assistant" };
    case "confirmation_requested":
      return { ...base, tone: "accent", title: "Read back and waited for yes", detail: describeAction(p.action) };
    case "write_failed":
      return { ...base, tone: "bad", title: `TMS write failed: ${str(p.code)}`, detail: isTrue(p.permanent) ? "permanent; handed to the desk" : "will be retried with the same key" };
    case "opted_out":
    case "opt_out":
      return { ...base, kind: "opted_out", tone: "bad", title: "STOP honoured: opted out", detail: "phone hashed onto the opt-out list; TMS told" };
    case "closed_abuse":
      return { ...base, tone: "bad", title: "Closed politely after abuse", detail: "shared the desk contact" };
    case "handoff":
      if (e.type === "decision") return null; // the event version carries the same reason
      return { ...base, tone: "warn", title: `Handed to the desk: ${str(p.reason).replace(/_/g, " ")}` };
    case "reminder_sent":
      if (e.type === "decision") return null;
      return { ...base, tone: "neutral", title: "Sent the one reminder after silence" };
    case "resolved":
      return { ...base, tone: "ok", title: `Resolved: ${label(OUTCOME_LABELS, str(p.outcome))}` };
    default:
      return null;
  }
}

// ------------------------------------------------------------------ turns

export interface Turn {
  /** 0 = the opening (before the first customer message); n = the n-th customer message. */
  index: number;
  events: TimelineEvent[];
  steps: ReasoningStep[];
  writes: WriteGroup[];
  startedAt: string | null;
  endedAt: string | null;
}

/**
 * Splits events at each customer message. The k-th `message_in` event and the k-th customer
 * message are written in the same request, so turn k sits right under that message.
 */
export function splitTurns(events: TimelineEvent[], lang?: string | null): Turn[] {
  const buckets: TimelineEvent[][] = [[]];
  for (const e of events) {
    if (e.type === "message_in") buckets.push([e]);
    else buckets[buckets.length - 1].push(e);
  }
  return buckets.map((evs, index) => {
    const steps = evs
      .map((e) => describeStep(e, lang))
      .filter((s): s is ReasoningStep => !!s)
      .map((s, i) => ({ s, i }))
      .sort((a, b) => (ORDER[a.s.kind] ?? 8) - (ORDER[b.s.kind] ?? 8) || a.i - b.i)
      .map(({ s }) => s);
    return {
      index,
      events: evs,
      steps: dedupeUnderstood(steps),
      writes: groupWrites(evs),
      startedAt: evs[0]?.createdAt ?? null,
      endedAt: evs[evs.length - 1]?.createdAt ?? null,
    };
  });
}

/** Rules and model readings of the same turn collapse into one headline marked "rules + LLM". */
function dedupeUnderstood(steps: ReasoningStep[]): ReasoningStep[] {
  const rules = steps.find((s) => s.kind === "understood");
  const llm = steps.find((s) => s.kind === "llm_understood");
  if (!rules || !llm) return steps;
  return steps.filter((s) => s !== rules).map((s) => (s === llm ? { ...s, detail: `${rules.title.replace(/^Understood: /, "rules saw: ")} · ${s.detail ?? ""}`.trim() } : s));
}

/** Whether a turn has anything worth a card (pure message traffic does not). */
export function turnHasReasoning(t: Turn): boolean {
  return t.steps.length > 0 || t.writes.length > 0;
}
