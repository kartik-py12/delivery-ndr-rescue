// Offline eval harness: replays labelled conversations through the engine with fake TMS ports and
// scores the outcome (what would have been written), the reply language and the promise guard.
// Deterministic: fixed clock, no network.

import { readFileSync } from "node:fs";
import { resolveBrandConfig, type AgentActionKind, type Lang, type Tone } from "@/lib/brands/config";
import { handleCustomerMessage, noReplyHandoff, reminder, startConversation } from "@/lib/agent/engine";
import { findForbiddenPromises } from "@/lib/agent/guard";
import { buildUnderstandMessages, DEFAULT_LLM_MODEL, estimateTokens, llmCostInr } from "@/lib/agent/llm";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import type { AgentContext, AgentPorts, AgentState, Decision, LlmUnderstandInput, PendingAction } from "@/lib/agent/types";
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
  transcript: TranscriptLine[];
  finalPhase: string;
}

export interface Bucket {
  total: number;
  actionOk: number;
  pass: number;
}

export interface EvalReport {
  generatedAt: string;
  clock: string;
  total: number;
  actionAccuracy: number;
  languageAccuracy: number;
  guardViolations: number;
  passRate: number;
  byAction: Record<string, Bucket>;
  byLanguage: Record<string, Bucket>;
  bySource: Record<string, Bucket>;
  llm: { model: string; fallbackCalls: number; turns: number; estInputTokens: number; estOutputTokens: number; estCostInr: number; estCostInrIfEveryTurn: number };
  failures: ConvResult[];
}

/** Monday 28 Dec 2026, 10:00 IST: today, +1 (Tue) and +2 (Wed) are all deliverable, and the morning slot is still open. */
export const DEFAULT_EVAL_NOW = "2026-12-28T04:30:00.000Z";
const OUTPUT_TOKENS_PER_CALL = 40;

export function loadJsonl(path: string): ConvRecord[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ConvRecord);
}

/** Fake TMS: 6 digits not starting with 9 = serviceable; 999999 / 9xxxxx = not serviceable; anything else invalid. */
export function makeFakePorts() {
  const writes: PendingAction[] = [];
  const llmInputs: LlmUnderstandInput[] = [];
  let optOuts = 0;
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
    // Records when the LLM WOULD be called (rules unsure) without calling anything.
    async understand(input) {
      llmInputs.push(input);
      return null;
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
  };
}

function bucketAdd(b: Record<string, Bucket>, key: string, r: ConvResult) {
  const x = (b[key] ??= { total: 0, actionOk: 0, pass: 0 });
  x.total++;
  if (r.actionOk) x.actionOk++;
  if (r.pass) x.pass++;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export async function runConversation(rec: ConvRecord, opts: { now?: string } = {}): Promise<ConvResult> {
  const now = new Date(rec.now ?? opts.now ?? DEFAULT_EVAL_NOW);
  const ctx = buildContext(rec, now);
  const fake = makeFakePorts();
  const transcript: TranscriptLine[] = [];
  const allReplies: string[] = [];
  const decisionsByTurn: Decision[][] = [];
  const repliesByTurn: string[][] = [];

  const start = startConversation(ctx);
  let state: AgentState = start.state;
  transcript.push(...start.replies.map((text) => ({ from: "bot" as const, text })));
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
      transcript.push({ from: "customer", text: turn });
      const res = await handleCustomerMessage(ctx, state, turn, fake.ports);
      state = res.state;
      transcript.push(...res.replies.map((text) => ({ from: "bot" as const, text })));
      allReplies.push(...res.replies);
      decisionsByTurn.push(res.decisions);
      repliesByTurn.push(res.replies);
      if (!langKnown && detectLanguage(turn).lang) langKnown = true;
      if (langKnown) checkLang(res.replies);
    }
    if (rec.gold.action === "opt_out") {
      const extra = await handleCustomerMessage(ctx, state, "hello? are you there", fake.ports);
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
      ok = noWrites() && state.phase === "closed" && last.includes(ctx.brandConfig.opsContact);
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

  const llmInputTokens = fake.llmInputs.reduce((sum, inp) => sum + estimateTokens(buildUnderstandMessages(inp).map((m) => m.content).join("\n")), 0);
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
    llmCalls: fake.llmInputs.length,
    llmInputTokens,
    transcript,
    finalPhase: state.phase,
  };
}

export async function runEval(records: ConvRecord[], opts: { now?: string } = {}): Promise<EvalReport> {
  const results: ConvResult[] = [];
  for (const rec of records) results.push(await runConversation(rec, opts));
  const byAction: Record<string, Bucket> = {};
  const byLanguage: Record<string, Bucket> = {};
  const bySource: Record<string, Bucket> = {};
  for (const r of results) {
    bucketAdd(byAction, r.action, r);
    bucketAdd(byLanguage, r.language, r);
    bucketAdd(bySource, r.source, r);
  }
  const langScored = results.filter((r) => r.langOk !== null);
  const fallbackCalls = results.reduce((s, r) => s + r.llmCalls, 0);
  const estInputTokens = results.reduce((s, r) => s + r.llmInputTokens, 0);
  const estOutputTokens = fallbackCalls * OUTPUT_TOKENS_PER_CALL;
  const turns = records.reduce((s, r) => s + r.customer_turns.length, 0);
  // What it would cost if every customer turn went to the LLM (the alternative design).
  const sampleInput = estimateTokens(buildUnderstandMessages({ reason: "CUSTOMER_NOT_REACHABLE", phase: "collecting", openQuestion: "slot", lang: "en", maskedText: "kal shaam ko bhej do please" }).map((m) => m.content).join("\n"));
  return {
    generatedAt: new Date(0).toISOString(), // stable output; the run is deterministic
    clock: opts.now ?? DEFAULT_EVAL_NOW,
    total: results.length,
    actionAccuracy: results.filter((r) => r.actionOk).length / Math.max(1, results.length),
    languageAccuracy: langScored.filter((r) => r.langOk).length / Math.max(1, langScored.length),
    guardViolations: results.filter((r) => !r.guardOk).length,
    passRate: results.filter((r) => r.pass).length / Math.max(1, results.length),
    byAction,
    byLanguage,
    bySource,
    llm: {
      model: DEFAULT_LLM_MODEL,
      fallbackCalls,
      turns,
      estInputTokens,
      estOutputTokens,
      estCostInr: llmCostInr(DEFAULT_LLM_MODEL, estInputTokens, estOutputTokens),
      estCostInrIfEveryTurn: llmCostInr(DEFAULT_LLM_MODEL, sampleInput * turns, OUTPUT_TOKENS_PER_CALL * turns),
    },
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
    out.push(
      `- LLM fallback: ${report.llm.fallbackCalls} calls over ${report.llm.turns} customer turns; est. ${report.llm.estInputTokens} in / ${report.llm.estOutputTokens} out tokens ≈ ₹${report.llm.estCostInr.toFixed(4)} (${report.llm.model}); if every turn used the LLM ≈ ₹${report.llm.estCostInrIfEveryTurn.toFixed(4)}`,
      "",
    );
    out.push("| Action | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(report.byAction)) out.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    out.push("", "| Language | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(report.byLanguage)) out.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    out.push("");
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
