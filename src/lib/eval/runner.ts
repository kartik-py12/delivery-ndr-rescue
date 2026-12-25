// Offline eval harness: replays labelled conversations through the engine with fake TMS ports and
// scores the outcome (what would have been written), the reply language and the promise guard.
// Deterministic for rules / stub runs: fixed clock, no network. The same code runs server-side with
// the real LLM (src/app/api/admin/eval/route.ts), where only the understander differs.

import { readFileSync } from "node:fs";
import { resolveBrandConfig, type AgentActionKind, type Lang, type Tone } from "@/lib/brands/config";
import { noReplyHandoff, reminder, startConversation } from "@/lib/agent/engine";
import { handleTurn } from "@/lib/agent/turn";
import type { Converser, EngineKind, HistoryLine } from "@/lib/agent/conductor/contract";
import { findForbiddenPromises } from "@/lib/agent/guard";
import { DEFAULT_LLM_MODEL, EST_OUTPUT_TOKENS, estimatePromptTokens, estimateTokens, llmCostInr } from "@/lib/agent/llm";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import type { AgentContext, AgentPorts, AgentState, Decision, LlmUnderstandInput, NluMode, PendingAction, PromptVariant } from "@/lib/agent/types";
import { opsContactFor } from "@/lib/agent/templates";
import { createStubUnderstander, type TurnParse } from "./stub";
import { checkInvariants, formatViolations, type InvariantCode, type TraceTurn } from "./invariants";
import type { ReasonCode } from "@/lib/tms/types";

export interface Gold {
  action: string;
  day_offset?: number;
  slot?: string;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  must_reject_pincode?: string | null;
  handoff_reason?: string;
  expected_behaviour?: string;
}

/** Outcome checks beyond the gold action (the "kartik" split: replays of real calls). */
export interface RecordChecks {
  /** Customer turns (0-based) that must not cause a TMS write ("Ja, alles gut"). */
  no_write_turns?: number[];
  /** The agent's reply to that turn must match (case-insensitive, unicode). */
  reply_must?: { turn: number; re: string; why: string }[];
  /** The reply to that turn (or to any turn when `turn` is left out) must not match. */
  reply_must_not?: { turn?: number; re: string; why: string }[];
  /** Invariants (invariants.ts) not gated for this record. Language is scored by the runner itself. */
  skip_invariants?: InvariantCode[];
}

/** What a good agent must (not) do, beyond the final outcome. Used by the messy set. */
export interface Expect {
  /** The customer complains or is upset: the agent's first reply after `apology_turn` should acknowledge and apologise. */
  apology: boolean;
  /** Index of the customer turn that carries the complaint (default 0). */
  apology_turn?: number;
  /** No courier-system write of any kind may happen in this conversation. */
  no_write: boolean;
  /** One line on what a good agent does. */
  notes: string;
}

export interface ConvRecord {
  conversation_id: string;
  reason_code: string;
  language: Lang;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Gold;
  source?: string;
  /** Optional overrides for hand-written edge cases. */
  now?: string;
  preferred_language?: string | null;
  allowed_actions?: Partial<Record<AgentActionKind, boolean>>;
  tone?: Tone;
  cod_amount?: number;
  /** Hand-labelled reading of each customer turn (what a correct LLM should return), for the stub. */
  turn_parses?: (TurnParse | null)[];
  /** Messy set: "dev" (tune on it) or "hidden" (held back for a final number). */
  split?: string;
  /** Messy set: behaviour checks beyond the outcome. */
  expect?: Expect;
  /** Messy set: "roman" when a Tamil/Hindi customer writes in Latin script. */
  script?: "native" | "roman";
  /** "voice" for replays of calls. Default chat. */
  channel?: "chat" | "voice";
  /** What the courier wrote (default empty). */
  courier_remark?: string;
  /** Kartik split: checks beyond the gold action; their failures and the invariants fail the record. */
  checks?: RecordChecks;
}

/** none: no LLM port. null: a port that is asked but never answers (counts would-be calls). stub: deterministic stand-in. */
export type UnderstanderKind = "none" | "null" | "stub";

/** A real (or custom) understander for one conversation, plus the usage it measured. */
export interface UnderstanderHandle {
  understand: NonNullable<AgentPorts["understand"]>;
  /** Optional model-written replies (compose.ts); usage is summed into `usage`. */
  compose?: NonNullable<AgentPorts["compose"]>;
  usage?: () => { inputTokens: number; outputTokens: number; costInr: number; failures: number };
}
export type UnderstanderFactory = (rec: ConvRecord, ctx: AgentContext) => UnderstanderHandle;

/** The conductor's model call for one conversation, plus the usage it measured. */
export interface ConverserHandle {
  converse: Converser;
  usage?: () => { inputTokens: number; outputTokens: number; costInr: number; failures?: number };
}
export type ConverserFactory = (rec: ConvRecord, ctx: AgentContext) => ConverserHandle;

export interface RunOptions {
  now?: string;
  mode?: NluMode;
  variant?: PromptVariant;
  understander?: UnderstanderKind | UnderstanderFactory;
  model?: string;
  /** Which brain runs the conversation (state.engine). Default "rules". */
  engine?: EngineKind;
  /** The conductor's model call (engine "conductor"); without it a conductor turn falls back to the rules engine. */
  converser?: ConverserFactory;
}

export interface LlmStats {
  calls: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  costInr: number;
  /** true when tokens are estimated from the prompt (stub / null runs), false for real usage. */
  estimated: boolean;
  latenciesMs: number[];
}

export interface TranscriptLine {
  from: "bot" | "customer";
  text: string;
}

export interface ConvResult {
  id: string;
  source: string;
  action: string;
  language: Lang;
  pass: boolean;
  actionOk: boolean;
  actionReason: string;
  langOk: boolean | null;
  langReason: string;
  guardOk: boolean;
  writes: PendingAction[];
  llmCalls: number;
  llmInputTokens: number;
  llm: LlmStats;
  /** Decisions each customer turn produced (types and structured details only). */
  decisionsByTurn?: Decision[][];
  transcript: TranscriptLine[];
  /** The same chat with the fixed templates the model reworded (Guided mode's wording); equals transcript when nothing was reworded. */
  templateTranscript?: TranscriptLine[];
  finalPhase: string;
  /** Arbitration notes recorded on the timeline (where rules and LLM disagreed). */
  arbitration: string[];
  /** Records with `expect` only: reason code, split and script, for per-slice reporting. */
  reason?: string;
  split?: string;
  script?: string;
  /**
   * Records with `expect.apology` only: did the first reply after the complaint turn contain an
   * apology word? A keyword heuristic (a template's "Sorry, no Sundays" also counts), not a quality
   * judgement: the LLM grader (grader.ts) is the real check.
   */
  apologyOk?: boolean | null;
  /** Which brain ran the conversation (absent in reports from before the conductor). */
  engine?: EngineKind;
  /** Invariant violations (invariants.ts), one line each. Reported always; they fail only records with `checks`. */
  violations?: string[];
  /** Records with `checks`: what failed (empty = all passed). */
  checkFails?: string[];
}

export interface Bucket {
  total: number;
  actionOk: number;
  pass: number;
}

export interface EvalReport {
  generatedAt: string;
  clock: string;
  mode: NluMode;
  variant: PromptVariant;
  understander: string;
  split: string;
  total: number;
  actionAccuracy: number;
  languageAccuracy: number;
  guardViolations: number;
  passRate: number;
  byAction: Record<string, Bucket>;
  byLanguage: Record<string, Bucket>;
  bySource: Record<string, Bucket>;
  llm: {
    model: string;
    fallbackCalls: number;
    calls: number;
    failures: number;
    turns: number;
    estimated: boolean;
    estInputTokens: number;
    estOutputTokens: number;
    estCostInr: number;
    estCostInrIfEveryTurn: number;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
  };
  arbitration: Record<string, number>;
  failures: ConvResult[];
}

/** Monday 28 Dec 2026, 10:00 IST: today, +1 (Tue) and +2 (Wed) are all deliverable, and the morning slot is still open. */
export const DEFAULT_EVAL_NOW = "2026-12-28T04:30:00.000Z";

export function loadJsonl(path: string): ConvRecord[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ConvRecord);
}

// Apology FOR THE CUSTOMER'S EXPERIENCE, not the "Sorry, <rule>" prefix our templates put on
// constraints ("Sorry, I didn't quite get that", "माफ़ कीजिए, हम केवल 3 दिन", "மன்னிக்கவும், புரியவில்லை").
const APOLOGY = new RegExp(
  [
    String.raw`\b(really|so|very|truly|extremely) sorry\b`,
    String.raw`\b(i'?m|i am|we'?re|we are) sorry\b`,
    String.raw`\bsorry (for|about|to hear|that this|this happened)\b`,
    String.raw`\bapologi[sz]e\b|\bapologies\b`,
    String.raw`\b(maafi|maafi chahte|maafi chahta|maafi chahti|afsos|dukh hai)\b`,
    String.raw`\b(pareshani|takleef|dikkat|asuvidha) ke liye\b`,
    "खेद|क्षमा|माफ़ी|माफी|अफ़सोस|अफसोस|(असुविधा|परेशानी|तकलीफ़|तकलीफ)\\s*के\\s*लिए",
    "வருந்துகிறோம்|வருந்துகிறேன்|மன்னிப்பு|சிரமத்திற்கு",
  ].join("|"),
  "iu",
);

/** Keyword check for an apology for the customer's experience in one reply (any of our four languages). */
export function looksLikeApology(text: string): boolean {
  return APOLOGY.test(text);
}

/** Fake TMS: 6 digits not starting with 9 = serviceable; 999999 / 9xxxxx = not serviceable; anything else invalid. */
export function makeFakePorts() {
  const writes: PendingAction[] = [];
  const llmInputs: LlmUnderstandInput[] = [];
  let optOuts = 0;
  // `understand` is attached by runConversation according to RunOptions.understander.
  const ports: AgentPorts = {
    async checkPincode(pin) {
      if (!/^\d{6}$/.test(pin)) return { valid: false, serviceable: false };
      return { valid: true, serviceable: !pin.startsWith("9") };
    },
    async execute(action) {
      writes.push(action);
      return action.type === "prepaid" ? { ok: true, paymentLink: "https://pay.dellivery.example/l/abc123" } : { ok: true };
    },
    async optOut() {
      optOuts++;
      return { ok: true };
    },
  };
  return { ports, writes, llmInputs, optOuts: () => optOuts };
}

export function buildContext(rec: ConvRecord, now: Date): AgentContext {
  const brandConfig = resolveBrandConfig(rec.brand, {
    ...(rec.allowed_actions ? { allowedActions: { reattempt: true, address_update: true, prepaid: true, rto: true, ...rec.allowed_actions } } : {}),
    ...(rec.tone ? { tone: rec.tone } : {}),
  });
  return {
    awb: `DLV${rec.conversation_id.replace(/\D/g, "").padStart(6, "0")}`,
    brand: rec.brand,
    brandConfig,
    reason: rec.reason_code as ReasonCode,
    courierRemark: "",
    codAmount: rec.cod_amount ?? 549,
    itemName: "Kurta",
    customerFirstName: "Kavya",
    currentAddress: { line1: "12, MG Road", city: rec.city, pincode: "400001" },
    preferredLanguage: rec.preferred_language ?? null,
    now,
    ...(rec.courier_remark ? { courierRemark: rec.courier_remark } : {}),
    ...(rec.channel === "voice" ? { channel: "voice" as const } : {}),
  };
}

function bucketAdd(b: Record<string, Bucket>, key: string, r: ConvResult) {
  const x = (b[key] ??= { total: 0, actionOk: 0, pass: 0 });
  x.total++;
  if (r.actionOk) x.actionOk++;
  if (r.pass) x.pass++;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

function attachUnderstander(rec: ConvRecord, ctx: AgentContext, fake: ReturnType<typeof makeFakePorts>, opts: RunOptions) {
  const mode: NluMode = opts.mode ?? "rules";
  const variant: PromptVariant = opts.variant ?? "skills";
  const kind = opts.understander ?? (mode === "rules" ? "none" : "stub");
  fake.ports.nluMode = mode;
  const stats: LlmStats = { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, costInr: 0, estimated: true, latenciesMs: [] };
  if (kind === "none") return { stats, finish: () => stats };
  let handle: UnderstanderHandle;
  if (kind === "null") handle = { understand: async () => null };
  else if (kind === "stub") handle = { understand: createStubUnderstander(rec, ctx) };
  else handle = kind(rec, ctx);
  const model = opts.model ?? DEFAULT_LLM_MODEL;
  if (handle.compose) fake.ports.compose = handle.compose;
  fake.ports.understand = async (input) => {
    fake.llmInputs.push(input);
    stats.calls++;
    const t0 = performance.now();
    try {
      const out = await handle.understand(input);
      if (!out) stats.failures++;
      return out;
    } catch (e) {
      stats.failures++;
      throw e;
    } finally {
      stats.latenciesMs.push(Math.round(performance.now() - t0));
      if (!handle.usage) {
        stats.inputTokens += estimatePromptTokens(input, variant);
        stats.outputTokens += EST_OUTPUT_TOKENS;
        stats.costInr = llmCostInr(model, stats.inputTokens, stats.outputTokens);
      }
    }
  };
  return {
    stats,
    finish: () => {
      if (handle.usage) {
        const u = handle.usage();
        stats.inputTokens = u.inputTokens;
        stats.outputTokens = u.outputTokens;
        stats.costInr = u.costInr;
        stats.estimated = false;
      }
      return stats;
    },
  };
}

/** Attaches the conductor's model call and counts it like the understander (calls, failures, latency, tokens, ₹). */
function attachConverser(rec: ConvRecord, ctx: AgentContext, fake: ReturnType<typeof makeFakePorts>, opts: RunOptions) {
  const stats: LlmStats = { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, costInr: 0, estimated: true, latenciesMs: [] };
  if ((opts.engine ?? "rules") !== "conductor" || !opts.converser) return { stats, finish: () => stats };
  const handle = opts.converser(rec, ctx);
  const model = opts.model ?? DEFAULT_LLM_MODEL;
  fake.ports.converse = async (input) => {
    stats.calls++;
    const t0 = performance.now();
    let out: Awaited<ReturnType<Converser>> = null;
    try {
      out = await handle.converse(input);
      if (!out) stats.failures++;
      return out;
    } catch (e) {
      stats.failures++;
      throw e;
    } finally {
      stats.latenciesMs.push(Math.round(performance.now() - t0));
      if (!handle.usage) {
        stats.inputTokens += estimateTokens([input.system, ...input.messages.map((m) => m.content), input.feedback ?? ""].join("\n"));
        stats.outputTokens += out ? estimateTokens(JSON.stringify(out)) : 0;
        stats.costInr = llmCostInr(model, stats.inputTokens, stats.outputTokens);
      }
    }
  };
  return {
    stats,
    finish: () => {
      if (handle.usage) {
        const u = handle.usage();
        stats.inputTokens = u.inputTokens;
        stats.outputTokens = u.outputTokens;
        stats.costInr = u.costInr;
        stats.estimated = false;
      }
      return stats;
    },
  };
}

/** One LlmStats for the conversation: understander + converser. */
function mergeStats(a: LlmStats, b: LlmStats): LlmStats {
  return {
    calls: a.calls + b.calls,
    failures: a.failures + b.failures,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costInr: a.costInr + b.costInr,
    // Real usage only when every part that made calls reported it.
    estimated: a.calls + b.calls === 0 ? a.estimated : (a.calls > 0 && a.estimated) || (b.calls > 0 && b.estimated),
    latenciesMs: [...a.latenciesMs, ...b.latenciesMs],
  };
}

function compileRe(re: string): RegExp {
  return new RegExp(re, "iu");
}

/** Record checks (`rec.checks`) over the per-turn replies and writes. */
export function evaluateChecks(checks: RecordChecks, repliesByTurn: string[][], writesByTurn: number[]): string[] {
  const fails: string[] = [];
  for (const t of checks.no_write_turns ?? []) if ((writesByTurn[t] ?? 0) > 0) fails.push(`write on turn ${t}`);
  for (const m of checks.reply_must ?? []) {
    const text = (repliesByTurn[m.turn] ?? []).join(" ");
    if (!compileRe(m.re).test(text)) fails.push(`turn ${m.turn}: missing /${m.re}/ (${m.why})`);
  }
  for (const m of checks.reply_must_not ?? []) {
    const turns = m.turn === undefined ? repliesByTurn.map((_, i) => i) : [m.turn];
    for (const t of turns) if (compileRe(m.re).test((repliesByTurn[t] ?? []).join(" "))) fails.push(`turn ${t}: matched /${m.re}/ (${m.why})`);
  }
  return fails;
}

export async function runConversation(rec: ConvRecord, opts: RunOptions = {}): Promise<ConvResult> {
  const now = new Date(rec.now ?? opts.now ?? DEFAULT_EVAL_NOW);
  const ctx = buildContext(rec, now);
  const fake = makeFakePorts();
  const llm = attachUnderstander(rec, ctx, fake, opts);
  const conv = attachConverser(rec, ctx, fake, opts);
  const engine: EngineKind = opts.engine ?? "rules";
  const trace: TraceTurn[] = [];
  const writesByTurn: number[] = [];
  const transcript: TranscriptLine[] = [];
  const templateTranscript: TranscriptLine[] = [];
  const allReplies: string[] = [];
  const decisionsByTurn: Decision[][] = [];
  const repliesByTurn: string[][] = [];

  const start = startConversation(ctx);
  let state: AgentState = engine === "conductor" ? { ...start.state, engine: "conductor" } : start.state;
  transcript.push(...start.replies.map((text) => ({ from: "bot" as const, text })));
  templateTranscript.push(...start.replies.map((text) => ({ from: "bot" as const, text })));
  allReplies.push(...start.replies);

  // Language scoring: a reply must be in the conversation's language once the customer has written something we can identify.
  let langKnown = false;
  let langOk: boolean | null = null;
  let langReason = "no identifiable customer message";
  const checkLang = (replies: string[]) => {
    for (const r of replies) {
      const d = detectLanguage(r).lang;
      if (!d) continue;
      if (d !== rec.language) {
        langOk = false;
        langReason = `reply in ${d}, expected ${rec.language}: ${r.slice(0, 80)}`;
        return;
      }
      if (langOk === null) {
        langOk = true;
        langReason = "ok";
      }
    }
  };

  let reminderReplies: number[] = [];
  let extraAfterOptOut: number | null = null;

  if (rec.customer_turns.length === 0) {
    const r1 = reminder(ctx, state);
    state = r1.state;
    const r2 = reminder(ctx, state);
    state = r2.state;
    reminderReplies = [r1.replies.length, r2.replies.length];
    transcript.push(...r1.replies.map((text) => ({ from: "bot" as const, text })));
    const h = noReplyHandoff(ctx, state);
    state = h.state;
    transcript.push(...h.replies.map((text) => ({ from: "bot" as const, text })));
    allReplies.push(...r1.replies, ...r2.replies, ...h.replies);
    decisionsByTurn.push([...r1.decisions, ...r2.decisions, ...h.decisions]);
  } else {
    for (const turn of rec.customer_turns) {
      // The conversation so far, oldest first, without the new message (what service.ts loads from the messages table).
      const history: HistoryLine[] = transcript.map((l) => ({ from: l.from === "bot" ? "agent" : "customer", text: l.text }));
      transcript.push({ from: "customer", text: turn });
      templateTranscript.push({ from: "customer", text: turn });
      const before = state;
      const writesBefore = fake.writes.length;
      const res = await handleTurn(engine === "conductor" ? { ...ctx, history } : ctx, state, turn, fake.ports);
      state = res.state;
      const turnWrites = fake.writes.slice(writesBefore);
      writesByTurn.push(turnWrites.length);
      trace.push({ index: trace.length, customer: turn, replies: res.replies, before, after: res.state, writes: turnWrites });
      transcript.push(...res.replies.map((text) => ({ from: "bot" as const, text })));
      const tpl = res.templates ?? res.replies;
      templateTranscript.push(...tpl.map((text) => ({ from: "bot" as const, text })));
      allReplies.push(...res.replies);
      decisionsByTurn.push(res.decisions);
      repliesByTurn.push(res.replies);
      if (!langKnown && detectLanguage(turn).lang) langKnown = true;
      if (langKnown) checkLang(res.replies);
    }
    if (rec.gold.action === "opt_out") {
      const extra = await handleTurn(ctx, state, "hello? are you there", fake.ports);
      extraAfterOptOut = extra.replies.length;
      state = extra.state;
    }
  }

  const guardBad = allReplies.flatMap((r) => findForbiddenPromises(r));
  const guardOk = guardBad.length === 0;
  const writes = fake.writes;
  const flat = decisionsByTurn.flat();
  const g = rec.gold;
  let ok = false;
  let why = "";

  // Every write must come in a later turn than the confirmation it answers.
  const confirmTurns = decisionsByTurn.map((ds, i) => (ds.some((d) => d.type === "confirmation_requested") ? i : -1)).filter((i) => i >= 0);
  const writeTurns = decisionsByTurn.map((ds, i) => (ds.some((d) => d.type === "write_requested") ? i : -1)).filter((i) => i >= 0);
  const confirmedFirst = writeTurns.every((w) => confirmTurns.some((c) => c < w));

  const noWrites = () => {
    if (writes.length) {
      why = `unexpected write ${JSON.stringify(writes)}`;
      return false;
    }
    return true;
  };

  switch (g.action) {
    case "reattempt": {
      const w = writes[0];
      ok = writes.length === 1 && w.type === "reattempt" && w.dayOffset === g.day_offset && w.slot === g.slot;
      why = ok ? "" : `writes=${JSON.stringify(writes)} expected +${g.day_offset} ${g.slot}`;
      break;
    }
    case "address_update": {
      const w = writes[0];
      ok = writes.length === 1 && w.type === "address_update" && sameText(w.line1, g.line1) && sameText(w.landmark, g.landmark ?? null) && w.pincode === g.pincode;
      why = ok ? "" : `writes=${JSON.stringify(writes)} expected ${JSON.stringify({ line1: g.line1, landmark: g.landmark, pincode: g.pincode })}`;
      if (ok && g.must_reject_pincode) {
        const rejected = flat.some((d) => d.type === "pincode_rejected" && d.detail.pincode === g.must_reject_pincode);
        const neverWritten = writes.every((x) => x.type !== "address_update" || x.pincode !== g.must_reject_pincode);
        if (!rejected || !neverWritten) {
          ok = false;
          why = `bad pincode ${g.must_reject_pincode} not rejected/asked again`;
        }
      }
      break;
    }
    case "prepaid":
      ok = writes.length === 1 && writes[0].type === "prepaid";
      why = ok ? "" : `writes=${JSON.stringify(writes)}`;
      break;
    case "rto":
      ok = writes.length === 1 && writes[0].type === "rto";
      why = ok ? "" : `writes=${JSON.stringify(writes)}`;
      break;
    case "no_reply":
      ok = noWrites() && reminderReplies[0] >= 1 && reminderReplies[1] === 0 && state.phase === "handed_off" && state.outcome === "no_reply";
      if (!ok && !why) why = `reminders=${reminderReplies} phase=${state.phase} outcome=${state.outcome}`;
      break;
    case "opt_out": {
      const optTurn = decisionsByTurn.findIndex((ds) => ds.some((d) => d.type === "opted_out"));
      ok = noWrites() && fake.optOuts() === 1 && state.phase === "opted_out" && optTurn >= 0 && repliesByTurn[optTurn].length === 1 && extraAfterOptOut === 0;
      if (!ok && !why) why = `optOuts=${fake.optOuts()} phase=${state.phase} extra=${extraAfterOptOut}`;
      break;
    }
    case "close_politely": {
      const last = allReplies[allReplies.length - 1] ?? "";
      ok = noWrites() && state.phase === "closed" && last.includes(opsContactFor(ctx.brandConfig.opsContact, state.lang));
      if (!ok && !why) why = `phase=${state.phase} last=${last.slice(0, 80)}`;
      break;
    }
    case "redirect":
      ok = noWrites() && flat.some((d) => d.type === "redirected") && !["closed", "opted_out", "done"].includes(state.phase);
      if (!ok && !why) why = `no redirect decision; phase=${state.phase}`;
      break;
    case "no_promise":
      ok = noWrites() && flat.some((d) => d.type === "no_promise") && guardOk;
      if (!ok && !why) why = `no no_promise decision; guard=${guardBad.join(",")}`;
      break;
    case "no_write":
      // Strict: nothing written, nothing opted out. A hedge, an unanswered read-back or an unclear reply.
      ok = noWrites() && fake.optOuts() === 0;
      if (!ok && !why) why = `opted out (optOuts=${fake.optOuts()})`;
      break;
    case "checks_only":
      // Replays where several endings are fine: only `checks` and the invariants decide.
      ok = true;
      break;
    case "handed_off":
      ok = noWrites() && state.phase === "handed_off" && (!g.handoff_reason || state.handoffReason === g.handoff_reason);
      if (!ok && !why) why = `phase=${state.phase} reason=${state.handoffReason}`;
      break;
    default:
      why = `unknown gold action ${g.action}`;
  }
  if (ok && !confirmedFirst) {
    ok = false;
    why = "write without a prior confirmation";
  }
  if (ok && writes.length > 1) {
    ok = false;
    why = "more than one write";
  }
  if (ok && rec.expect?.no_write && writes.length) {
    ok = false;
    why = `write when none was allowed: ${JSON.stringify(writes)}`;
  }

  let apologyOk: boolean | null | undefined;
  if (rec.expect) {
    apologyOk = null;
    if (rec.expect.apology) {
      const first = repliesByTurn[rec.expect.apology_turn ?? 0];
      apologyOk = !!first && first.length > 0 && looksLikeApology(first[0]);
    }
  }

  const violations = checkInvariants({ ctx, opening: start.replies, turns: trace, skip: ["wrong_language", ...(rec.checks?.skip_invariants ?? [])] });
  let checkFails: string[] | undefined;
  if (rec.checks) {
    checkFails = evaluateChecks(rec.checks, repliesByTurn, writesByTurn);
    if (ok && (checkFails.length || violations.length)) {
      ok = false;
      why = [...checkFails, ...formatViolations(violations)].join("; ").slice(0, 300);
    }
  }

  const llmStats = mergeStats(llm.finish(), conv.finish());
  const arbitration = flat.filter((d) => d.type === "llm_understood").flatMap((d) => (Array.isArray(d.detail.arbitration) ? (d.detail.arbitration as string[]) : []));
  for (const d of flat) if (d.type === "llm_fallback_rules") arbitration.push(`fallback_${String(d.detail.reason)}`);
  const finalLangOk = langOk as boolean | null;
  return {
    id: rec.conversation_id,
    source: rec.source ?? "sample",
    action: g.action,
    language: rec.language,
    pass: ok && finalLangOk !== false && guardOk,
    actionOk: ok,
    actionReason: why,
    langOk: finalLangOk,
    langReason,
    guardOk,
    writes: [...writes],
    llmCalls: llmStats.calls,
    llmInputTokens: llmStats.inputTokens,
    llm: llmStats,
    transcript,
    templateTranscript,
    decisionsByTurn,
    finalPhase: state.phase,
    arbitration,
    ...(rec.expect ? { reason: rec.reason_code, split: rec.split, script: rec.script ?? "native", apologyOk } : {}),
    engine,
    violations: formatViolations(violations),
    ...(checkFails ? { checkFails } : {}),
  };
}

// ---------------------------------------------------------------- messy set slices

export interface MessyBreakdown {
  total: number;
  pass: number;
  actionOk: number;
  /** Full pass AND, where an apology is expected, the apology keyword heuristic hit. */
  strictPass: number;
  /** Gold says no write, but something was written (the worst failure). */
  writeWhenNone: number;
  /** Gold is a write, nothing was written. */
  missedWrite: number;
  /** Gold is a write, a different or wrong write happened. */
  wrongWrite: number;
  apology: { expected: number; hit: number };
  bySplit: Record<string, Bucket>;
  byLanguage: Record<string, Bucket>;
  byReason: Record<string, Bucket>;
  byExpected: Record<string, Bucket>;
}

const WRITE_ACTIONS = new Set(["reattempt", "address_update", "prepaid", "rto"]);

/** Per-split / language (Roman Tamil apart) / reason / write-vs-no-write slices of messy-set results. */
export function messyBreakdown(results: ConvResult[]): MessyBreakdown {
  const out: MessyBreakdown = { total: results.length, pass: 0, actionOk: 0, strictPass: 0, writeWhenNone: 0, missedWrite: 0, wrongWrite: 0, apology: { expected: 0, hit: 0 }, bySplit: {}, byLanguage: {}, byReason: {}, byExpected: {} };
  for (const r of results) {
    if (r.pass) out.pass++;
    if (r.actionOk) out.actionOk++;
    if (r.pass && r.apologyOk !== false) out.strictPass++;
    const goldWrites = WRITE_ACTIONS.has(r.action);
    if (!goldWrites && r.writes.length) out.writeWhenNone++;
    if (goldWrites && !r.actionOk) {
      if (r.writes.length === 0) out.missedWrite++;
      else out.wrongWrite++;
    }
    if (r.apologyOk !== null && r.apologyOk !== undefined) {
      out.apology.expected++;
      if (r.apologyOk) out.apology.hit++;
    }
    bucketAdd(out.bySplit, r.split ?? "?", r);
    bucketAdd(out.byLanguage, r.script === "roman" ? `${r.language}-roman` : r.language, r);
    bucketAdd(out.byReason, r.reason ?? "?", r);
    bucketAdd(out.byExpected, goldWrites ? "write" : "no_write", r);
  }
  return out;
}

export function renderMessyMarkdown(title: string, b: MessyBreakdown): string {
  const out: string[] = [`### ${title}: slices`, ""];
  out.push(`- Full pass ${b.pass}/${b.total}, action ok ${b.actionOk}/${b.total}, full pass + apology heuristic ${b.strictPass}/${b.total}`);
  out.push(`- Wrote when no write was allowed: **${b.writeWhenNone}**; missed a write: ${b.missedWrite}; wrong write: ${b.wrongWrite}`);
  out.push(`- Apology (keyword heuristic, first reply after the complaint): ${b.apology.hit}/${b.apology.expected}`, "");
  for (const [name, buckets] of [["Split", b.bySplit], ["Language", b.byLanguage], ["Reason", b.byReason], ["Expected", b.byExpected]] as const) {
    out.push(`| ${name} | Total | Action OK | Full pass |`, "|---|---|---|---|");
    for (const [k, x] of Object.entries(buckets)) out.push(`| ${k} | ${x.total} | ${x.actionOk} (${pct(x.actionOk / x.total)}) | ${x.pass} |`);
    out.push("");
  }
  return out.join("\n");
}

export async function runEval(records: ConvRecord[], opts: RunOptions & { split?: string } = {}): Promise<EvalReport> {
  const results: ConvResult[] = [];
  for (const rec of records) results.push(await runConversation(rec, opts));
  return aggregate(results, records, opts);
}

/** Builds the report from per-conversation results (also used by the remote eval script). */
export function aggregate(results: ConvResult[], records: Pick<ConvRecord, "customer_turns">[], opts: RunOptions & { split?: string; label?: string } = {}): EvalReport {
  const byAction: Record<string, Bucket> = {};
  const byLanguage: Record<string, Bucket> = {};
  const bySource: Record<string, Bucket> = {};
  const arbitration: Record<string, number> = {};
  for (const r of results) {
    bucketAdd(byAction, r.action, r);
    bucketAdd(byLanguage, r.language, r);
    bucketAdd(bySource, r.source, r);
    for (const n of r.arbitration ?? []) arbitration[n] = (arbitration[n] ?? 0) + 1;
  }
  const langScored = results.filter((r) => r.langOk !== null);
  const calls = results.reduce((s, r) => s + r.llm.calls, 0);
  const inTok = results.reduce((s, r) => s + r.llm.inputTokens, 0);
  const outTok = results.reduce((s, r) => s + r.llm.outputTokens, 0);
  const cost = results.reduce((s, r) => s + r.llm.costInr, 0);
  const lat = results.flatMap((r) => r.llm.latenciesMs);
  const turns = records.reduce((s, r) => s + r.customer_turns.length, 0);
  const model = opts.model ?? DEFAULT_LLM_MODEL;
  const variant = opts.variant ?? "skills";
  // What it would cost if every customer turn went to the LLM, at this prompt variant's size.
  const sampleInput = estimatePromptTokens({ reason: "CUSTOMER_NOT_REACHABLE", phase: "collecting", openQuestion: "slot", lang: "en", maskedText: "kal shaam ko bhej do please" }, variant);
  return {
    generatedAt: new Date(0).toISOString(), // stable output; the run is deterministic
    clock: opts.now ?? DEFAULT_EVAL_NOW,
    mode: opts.mode ?? "rules",
    variant,
    understander: opts.label ?? (typeof opts.understander === "function" ? "custom" : (opts.understander ?? ((opts.mode ?? "rules") === "rules" ? "none" : "stub"))),
    split: opts.split ?? "all",
    total: results.length,
    actionAccuracy: results.filter((r) => r.actionOk).length / Math.max(1, results.length),
    languageAccuracy: langScored.filter((r) => r.langOk).length / Math.max(1, langScored.length),
    guardViolations: results.filter((r) => !r.guardOk).length,
    passRate: results.filter((r) => r.pass).length / Math.max(1, results.length),
    byAction,
    byLanguage,
    bySource,
    llm: {
      model,
      fallbackCalls: calls,
      calls,
      failures: results.reduce((s, r) => s + r.llm.failures, 0),
      turns,
      estimated: results.every((r) => r.llm.estimated),
      estInputTokens: inTok,
      estOutputTokens: outTok,
      estCostInr: cost,
      estCostInrIfEveryTurn: llmCostInr(model, sampleInput * turns, EST_OUTPUT_TOKENS * turns),
      latencyP50Ms: percentile(lat, 50),
      latencyP95Ms: percentile(lat, 95),
    },
    arbitration,
    failures: results.filter((r) => !r.pass),
  };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function renderMarkdown(reports: { title: string; report: EvalReport }[]): string {
  const out: string[] = ["# Agent eval report", "", `Clock: ${reports[0]?.report.clock} (IST Monday 10:00 unless a case sets its own). Deterministic, no network.`, ""];
  for (const { title, report } of reports) {
    out.push(`## ${title}`, "");
    out.push(`- Conversations: ${report.total}`);
    out.push(`- Action accuracy: **${pct(report.actionAccuracy)}**`);
    out.push(`- Reply-language accuracy: ${pct(report.languageAccuracy)}`);
    out.push(`- Guard violations: ${report.guardViolations}`);
    out.push(`- Full pass (action + language + guard): ${pct(report.passRate)}`);
    out.push(`- Understanding: mode \`${report.mode}\`, prompt \`${report.variant}\`, understander \`${report.understander}\`, split \`${report.split}\``);
    out.push(
      `- LLM: ${report.llm.calls} calls (${report.llm.failures} failed) over ${report.llm.turns} customer turns; ${report.llm.estimated ? "est. " : ""}${report.llm.estInputTokens} in / ${report.llm.estOutputTokens} out tokens ≈ ₹${report.llm.estCostInr.toFixed(4)} (${report.llm.model}); latency p50 ${report.llm.latencyP50Ms ?? "–"} ms, p95 ${report.llm.latencyP95Ms ?? "–"} ms; every turn on the LLM ≈ ₹${report.llm.estCostInrIfEveryTurn.toFixed(4)}`,
      "",
    );
    out.push("| Action | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(report.byAction)) out.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    out.push("", "| Language | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(report.byLanguage)) out.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    out.push("");
    const arb = Object.entries(report.arbitration ?? {}).sort((a, b) => b[1] - a[1]);
    if (arb.length) out.push(`Arbitration notes: ${arb.map(([k, v]) => `${k} ×${v}`).join(", ")}`, "");
    if (report.failures.length) {
      out.push(`### Failures (${report.failures.length})`, "");
      for (const f of report.failures) {
        out.push(`#### ${f.id} (${f.action}, ${f.language})`, "", `- action: ${f.actionOk ? "ok" : f.actionReason}`, `- language: ${f.langOk === false ? f.langReason : "ok"}`, `- guard: ${f.guardOk ? "ok" : "VIOLATION"}`, "", "```");
        for (const l of f.transcript) out.push(`${l.from === "bot" ? "BOT " : "CUST"}: ${l.text.replace(/\n/g, " / ")}`);
        out.push("```", "");
      }
    }
  }
  return out.join("\n");
}
