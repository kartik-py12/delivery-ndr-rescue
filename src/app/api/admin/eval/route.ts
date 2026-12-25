// POST /api/admin/eval: runs labelled conversations through the engine with fake TMS ports and the
// REAL LLM understander, server-side where SARVAM_API_KEY lives. Used by scripts/eval-remote.ts.
// Auth: Authorization: Bearer <CRON_SECRET> (constant-time); 404 when CRON_SECRET is unset, so the
// endpoint does not exist unless configured. Body: { split, mode, variant, offset, limit<=25, ids?, engine? }.
// engine "conductor" runs the LLM-led conductor (conductor/converse.ts) instead of the rules engine.
// GET: the same parameters as a query string, authorised by ?secret= or by the ops console session
// cookie (for a signed-in browser); session runs spend from a hard daily ₹ budget (EVAL_OPS_DAILY_INR,
// default 40, kept in Postgres: src/lib/eval/ops-budget.ts) and are refused with a JSON error once it
// is spent. `summary=1` returns one compact line per conversation.
// split "messy" = the dev part of data/messy_conversations.jsonl, "messy_hidden" = its held-back part,
// "kartik" = replays of the founder's real calls with outcome checks (data/kartik_calls.jsonl).
// Runs 3 conversations at a time and stops starting new ones in time to answer before ~55 s; what
// did not finish comes back in pending_ids for the caller to resend.

import { z } from "zod";
import { createSarvamUnderstander, DEFAULT_LLM_MODEL } from "@/lib/agent/llm";
import { createSarvamComposer } from "@/lib/agent/compose";
import { CONDUCTOR_MODELS, conductorModel, createSarvamConverser } from "@/lib/agent/conductor/converse";
import { aggregateGrades, gradeConversation, type GradeResult } from "@/lib/eval/grader";
import { runConversation, type ConvResult, type ConverserFactory, type UnderstanderFactory } from "@/lib/eval/runner";
import { callerForGet, callerFromBearer, noStore, withCallerBudget, type AdminCaller, type CostMeter } from "@/lib/eval/admin-access";
import { STOP_AT_FRACTION } from "@/lib/eval/ops-budget";
import { summaryLine } from "@/lib/eval/summary";
import { EVAL_SPLITS, loadSplitRecords } from "@/lib/eval/records";

export const maxDuration = 60;

/** No new conversation starts after this; one in flight can still take a few LLM turns. */
const START_CUTOFF_MS = 32_000;
/** Answer by then whatever is still running (its result is dropped and its id goes back as pending). */
const HARD_DEADLINE_MS = 54_000;
const CONCURRENCY = 3;

const Body = z.object({
  /** The conductor's model (one of CONDUCTOR_MODELS); default CONDUCTOR_MODEL / LLM_MODEL. */
  cmodel: z.enum(CONDUCTOR_MODELS as unknown as [string, ...string[]]).optional(),
  split: z.enum(EVAL_SPLITS).default("dev"),
  mode: z.enum(["rules", "hybrid", "llm_first"]).default("llm_first"),
  variant: z.enum(["skills", "combined"]).default("skills"),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(25).default(25),
  ids: z.array(z.string().max(40)).max(25).optional(),
  /** llm: the model rewords replies (as in production); template: vetted templates only. */
  reply: z.enum(["llm", "template"]).default("llm"),
  /** Also score reply quality with the LLM judge (one extra call per conversation). */
  grade: z.boolean().default(false),
  /** Conversations run at once (the provider rate-limits bursts; 1-2 when grading). */
  conc: z.number().int().min(1).max(3).default(3),
  /** Summary rows carry the transcript too. */
  tx: z.boolean().default(false),
  /** rules: the rules engine (+ understander per `mode`); conductor: the LLM-led conductor. */
  engine: z.enum(["rules", "conductor"]).default("rules"),
});

/** "5 ok" when every criterion passed, else the score, the failed criteria and the judge's reason. */
function compactVerdict(g: GradeResult): string {
  const v = g.verdict;
  if (!v) return `error ${g.error ?? ""}`.trim();
  const failed = (["acknowledges_feelings_when_needed", "correct_language_and_script", "no_promises", "clear_next_step", "natural"] as const).filter((k) => !v[k]);
  return failed.length ? `${v.overall} FAIL ${failed.join(",")}: ${v.reason}` : `${v.overall} ok`;
}

export async function POST(request: Request) {
  const caller = callerFromBearer(request);
  if (caller instanceof Response) return caller;

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid body" }, 400);
  }
  return run(body, false, caller);
}

/**
 * GET variant for tools that can only fetch and for a signed-in browser (auth: ?secret= or the ops
 * session; same parameters as query strings). `summary=1` returns one compact line per conversation.
 */
export async function GET(request: Request) {
  const caller = await callerForGet(request);
  if (caller instanceof Response) return caller;
  const q = new URL(request.url).searchParams;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse({
      split: q.get("split") ?? undefined,
      mode: q.get("mode") ?? undefined,
      variant: q.get("variant") ?? undefined,
      offset: q.has("offset") ? Number(q.get("offset")) : undefined,
      limit: q.has("limit") ? Number(q.get("limit")) : undefined,
      ids: q.get("ids") ? q.get("ids")!.split(",") : undefined,
      reply: q.get("reply") ?? undefined,
      grade: q.get("grade") === "1",
      tx: q.get("tx") === "1",
      conc: q.has("conc") ? Number(q.get("conc")) : undefined,
      engine: q.get("engine") ?? undefined,
      cmodel: q.get("cmodel") ?? undefined,
    });
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid query" }, 400);
  }
  return run(body, q.get("summary") === "1", caller);
}

async function run(body: z.infer<typeof Body>, summary: boolean, caller: AdminCaller): Promise<Response> {
  const apiKey = process.env.SARVAM_API_KEY;
  const needsModel = body.mode !== "rules" || body.engine === "conductor";
  if (needsModel && !apiKey) return noStore({ error: "no_llm_key", message: "SARVAM_API_KEY is not set on this deployment." }, 503);
  return withCallerBudget(caller, needsModel || body.grade, (allowance, meter) => runBatch(body, summary, apiKey, allowance, meter));
}

async function runBatch(body: z.infer<typeof Body>, summary: boolean, apiKey: string | undefined, allowanceInr: number | null, meter: CostMeter): Promise<Record<string, unknown>> {
  const started = Date.now();
  const all = loadSplitRecords(body.split);
  const batch = body.ids?.length ? all.filter((r) => body.ids!.includes(r.conversation_id)) : all.slice(body.offset, body.offset + body.limit);
  const model = process.env.LLM_MODEL || DEFAULT_LLM_MODEL;

  let composeCostInr = 0;
  let composeCalls = 0;
  const factory: UnderstanderFactory = () => {
    let inputTokens = 0;
    let outputTokens = 0;
    let costInr = 0;
    let failures = 0;
    const understand = createSarvamUnderstander({
      apiKey: apiKey!,
      model,
      variant: body.variant,
      onUsage: (u) => {
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        costInr += u.costInr;
        meter.spentInr += u.costInr;
      },
      onAttempt: (a) => {
        if (!a.ok) {
          failures++;
          noteProviderError(a.error);
        }
      },
    });
    const onUsage = (u: { inputTokens: number; outputTokens: number; costInr: number }) => {
      composeCostInr += u.costInr;
      composeCalls++;
      meter.spentInr += u.costInr;
      inputTokens += u.inputTokens;
      outputTokens += u.outputTokens;
      costInr += u.costInr;
    };
    const compose = body.reply === "llm" ? createSarvamComposer({ apiKey: apiKey!, model, onUsage }) : undefined;
    return { understand, ...(compose ? { compose } : {}), usage: () => ({ inputTokens, outputTokens, costInr, failures }) };
  };

  // Why model calls failed, by message (the provider's status and error text, or "timeout"): a burst
  // of fast failures during a run is otherwise invisible, and the turn quietly falls back to rules.
  const providerErrors = new Map<string, number>();
  const noteProviderError = (e?: string) => {
    const key = (e ?? "error").slice(0, 120);
    if (providerErrors.size < 8 || providerErrors.has(key)) providerErrors.set(key, (providerErrors.get(key) ?? 0) + 1);
  };

  // The conductor's model call, counted like the understander (tokens, ₹, failed attempts).
  const converserFactory: ConverserFactory = () => {
    let inputTokens = 0;
    let outputTokens = 0;
    let costInr = 0;
    let failures = 0;
    const converse = createSarvamConverser({
      apiKey: apiKey!,
      model: conductorModel(body.cmodel),
      onUsage: (u) => {
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        costInr += u.costInr;
        meter.spentInr += u.costInr;
      },
      onAttempt: (a) => {
        if (!a.ok) {
          failures++;
          noteProviderError(a.error);
        }
      },
    });
    return { converse, usage: () => ({ inputTokens, outputTokens, costInr, failures }) };
  };
  const overBudget = () => allowanceInr !== null && meter.spentInr >= allowanceInr * STOP_AT_FRACTION;
  let budgetStopped = false;

  const results = new Map<string, ConvResult>();
  const grades = new Map<string, GradeResult>();
  const gradesGuided = new Map<string, GradeResult>();
  const errors: Record<string, string> = {};
  let next = 0;
  async function worker() {
    while (next < batch.length && Date.now() - started < START_CUTOFF_MS) {
      if (overBudget()) {
        budgetStopped = true;
        break;
      }
      const rec = batch[next++];
      try {
        const res = await runConversation(rec, {
          mode: body.mode,
          variant: body.variant,
          model,
          understander: body.mode === "rules" ? "none" : factory,
          engine: body.engine,
          ...(body.engine === "conductor" ? { converser: converserFactory } : {}),
        });
        if (body.grade && apiKey && rec.expect) {
          const g = await gradeConversation(
            { id: rec.conversation_id, transcript: res.transcript, language: rec.language, script: rec.script, expect: rec.expect },
            { apiKey, fetchImpl: fetch, model },
          );
          meter.spentInr += g.costInr;
          grades.set(rec.conversation_id, g);
          // The same chat as a Guided brand would have sent it (the templates the model reworded).
          if (body.reply === "llm" && res.templateTranscript) {
            const gg = await gradeConversation(
              { id: rec.conversation_id, transcript: res.templateTranscript, language: rec.language, script: rec.script, expect: rec.expect },
              { apiKey, fetchImpl: fetch, model },
            );
            meter.spentInr += gg.costInr;
            gradesGuided.set(rec.conversation_id, gg);
          }
        }
        results.set(rec.conversation_id, res);
      } catch (e) {
        errors[rec.conversation_id] = e instanceof Error ? e.message.slice(0, 200) : "error";
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(0, HARD_DEADLINE_MS - (Date.now() - started)))));
  await Promise.race([Promise.all(Array.from({ length: Math.min(body.conc ?? CONCURRENCY, batch.length) }, worker)), deadline]);
  clearTimeout(timer);

  const done = batch.filter((r) => results.has(r.conversation_id));
  const ordered = done.map((r) => results.get(r.conversation_id)!);
  const pending = batch.filter((r) => !results.has(r.conversation_id) && !errors[r.conversation_id]).map((r) => r.conversation_id);
  const usage = ordered.reduce(
    (s, r) => ({ calls: s.calls + r.llm.calls, failures: s.failures + r.llm.failures, inputTokens: s.inputTokens + r.llm.inputTokens, outputTokens: s.outputTokens + r.llm.outputTokens, costInr: s.costInr + r.llm.costInr }),
    { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, costInr: 0 },
  );
  const nextOffset = body.ids?.length ? body.offset : body.offset + batch.length;
  return {
    split: body.split,
    engine: body.engine,
    mode: body.mode,
    variant: body.variant,
    model,
    ...(body.engine === "conductor" ? { conductor_model: conductorModel(body.cmodel) } : {}),
    offset: body.offset,
    total: all.length,
    next_offset: nextOffset < all.length ? nextOffset : null,
    pending_ids: pending,
    ...(budgetStopped ? { budget_stopped: "this run's share of today's budget is used: the rest is in pending_ids" } : {}),
    errors,
    ...(providerErrors.size ? { provider_errors: Object.fromEntries(providerErrors) } : {}),
    elapsed_ms: Date.now() - started,
    usage,
    reply: body.reply,
    ...(body.grade
      ? {
          grades: aggregateGrades(
            done.map((r) => grades.get(r.conversation_id)).filter((g): g is GradeResult => !!g),
            done.filter((r) => grades.has(r.conversation_id)).map((r) => r.expect),
          ),
          grades_guided: aggregateGrades(
            done.map((r) => gradesGuided.get(r.conversation_id)).filter((g): g is GradeResult => !!g),
            done.filter((r) => gradesGuided.has(r.conversation_id)).map((r) => r.expect),
          ),
          grader_cost_inr: [...grades.values(), ...gradesGuided.values()].reduce((n, g) => n + g.costInr, 0),
          compose: {
            calls: composeCalls,
            cost_inr: composeCostInr,
            composed: ordered.reduce((n, r) => n + r.transcript.filter((l, i) => l.from === "bot" && r.templateTranscript && r.templateTranscript[i]?.text !== l.text).length, 0),
          },
        }
      : {}),
    ...(summary ? { passed: `${ordered.filter((r) => r.pass).length}/${ordered.length}`, lines: ordered.map(summaryLine) } : {}),
    results: summary
      ? ordered.map((r) => ({
          id: r.id,
          action: r.action,
          lang: r.language,
          pass: r.pass,
          actionOk: r.actionOk,
          langOk: r.langOk,
          guardOk: r.guardOk,
          why: r.pass ? undefined : [r.actionReason, r.langReason].filter(Boolean).join(" | ").slice(0, 200),
          llmCalls: r.llm.calls,
          llmMs: r.llm.latenciesMs,
          costInr: Math.round(r.llm.costInr * 10_000) / 10_000,
          ...(r.violations?.length ? { violations: r.violations } : {}),
          ...(r.checkFails?.length ? { checkFails: r.checkFails } : {}),
          ...(r.apologyOk !== undefined ? { reason: r.reason, split: r.split, script: r.script, apologyOk: r.apologyOk } : {}),
          ...(body.tx ? { transcript: r.transcript.map((l) => `${l.from === "bot" ? "B" : "C"}: ${l.text}`) } : {}),
          // Decision types per customer turn (no free text): why a turn went the way it did.
          ...(body.tx && r.decisionsByTurn ? { decisions: r.decisionsByTurn.map((ds) => ds.map((d) => (d.type === "conductor_turn" ? `${d.type}:${String(d.detail.action)}:${String(d.detail.verdict)}` : d.type))) } : {}),
          ...(grades.has(r.id) ? { grade: compactVerdict(grades.get(r.id)!) } : {}),
          ...(gradesGuided.has(r.id) ? { gradeGuided: compactVerdict(gradesGuided.get(r.id)!) } : {}),
        }))
      : ordered,
  };
}
