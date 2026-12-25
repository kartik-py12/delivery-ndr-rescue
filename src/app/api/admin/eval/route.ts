// POST /api/admin/eval: runs labelled conversations through the engine with fake TMS ports and the
// REAL LLM understander, server-side where SARVAM_API_KEY lives. Used by scripts/eval-remote.ts.
// Auth: Authorization: Bearer <CRON_SECRET> (constant-time); 404 when CRON_SECRET is unset, so the
// endpoint does not exist unless configured. Body: { split, mode, variant, offset, limit<=25, ids? }.
// split "messy" = the dev part of data/messy_conversations.jsonl, "messy_hidden" = its held-back part.
// Runs 3 conversations at a time and stops starting new ones in time to answer before ~55 s; what
// did not finish comes back in pending_ids for the caller to resend.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { createSarvamUnderstander, DEFAULT_LLM_MODEL } from "@/lib/agent/llm";
import { createSarvamComposer } from "@/lib/agent/compose";
import { aggregateGrades, gradeConversation, type GradeResult } from "@/lib/eval/grader";
import { runConversation, type ConvRecord, type ConvResult, type UnderstanderFactory } from "@/lib/eval/runner";
import { bearerMatches } from "@/lib/eval/auth";
import type { SplitsFile } from "@/lib/eval/splits";

export const maxDuration = 60;

/** No new conversation starts after this; one in flight can still take a few LLM turns. */
const START_CUTOFF_MS = 32_000;
/** Answer by then whatever is still running (its result is dropped and its id goes back as pending). */
const HARD_DEADLINE_MS = 54_000;
const CONCURRENCY = 3;

const Body = z.object({
  split: z.enum(["dev", "heldout", "all", "extra", "messy", "messy_hidden"]).default("dev"),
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
});

/** "5 ok" when every criterion passed, else the score, the failed criteria and the judge's reason. */
function compactVerdict(g: GradeResult): string {
  const v = g.verdict;
  if (!v) return `error ${g.error ?? ""}`.trim();
  const failed = (["acknowledges_feelings_when_needed", "correct_language_and_script", "no_promises", "clear_next_step", "natural"] as const).filter((k) => !v[k]);
  return failed.length ? `${v.overall} FAIL ${failed.join(",")}: ${v.reason}` : `${v.overall} ok`;
}

function noStore(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function loadRecords(split: string): ConvRecord[] {
  const parse = (file: string) =>
    readFileSync(file, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ConvRecord);
  if (split === "extra") {
    const file = path.join(process.cwd(), "data", "extra_conversations.jsonl");
    return existsSync(file) ? parse(file) : [];
  }
  if (split === "messy" || split === "messy_hidden") {
    const file = path.join(process.cwd(), "data", "messy_conversations.jsonl");
    const part = split === "messy" ? "dev" : "hidden";
    return existsSync(file) ? parse(file).filter((r) => r.split === part) : [];
  }
  const all = parse(path.join(process.cwd(), "data", "sample_conversations.jsonl"));
  if (split === "all") return all;
  const splits = JSON.parse(readFileSync(path.join(process.cwd(), "data", "splits.json"), "utf8")) as SplitsFile;
  return all.filter((r) => splits.assignments[r.conversation_id] === split);
}

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return noStore({ error: "not_found" }, 404);
  if (!bearerMatches(request.headers.get("authorization"), secret)) return noStore({ error: "unauthorized", message: "Send Authorization: Bearer <CRON_SECRET>." }, 401);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid body" }, 400);
  }
  return run(body, false);
}

/**
 * GET variant for tools that can only fetch (same auth via ?secret=, same parameters as query
 * strings). `summary=1` returns one compact line per conversation instead of full transcripts.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return noStore({ error: "not_found" }, 404);
  const q = new URL(request.url).searchParams;
  if (!bearerMatches(`Bearer ${q.get("secret") ?? ""}`, secret)) return noStore({ error: "unauthorized" }, 401);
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
    });
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid query" }, 400);
  }
  return run(body, q.get("summary") === "1");
}

async function run(body: z.infer<typeof Body>, summary: boolean): Promise<Response> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (body.mode !== "rules" && !apiKey) return noStore({ error: "no_llm_key", message: "SARVAM_API_KEY is not set on this deployment." }, 503);

  const started = Date.now();
  const all = loadRecords(body.split);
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
      },
      onAttempt: (a) => {
        if (!a.ok) failures++;
      },
    });
    const onUsage = (u: { inputTokens: number; outputTokens: number; costInr: number }) => {
      composeCostInr += u.costInr;
      composeCalls++;
      inputTokens += u.inputTokens;
      outputTokens += u.outputTokens;
      costInr += u.costInr;
    };
    const compose = body.reply === "llm" ? createSarvamComposer({ apiKey: apiKey!, model, onUsage }) : undefined;
    return { understand, ...(compose ? { compose } : {}), usage: () => ({ inputTokens, outputTokens, costInr, failures }) };
  };

  const results = new Map<string, ConvResult>();
  const grades = new Map<string, GradeResult>();
  const gradesGuided = new Map<string, GradeResult>();
  const errors: Record<string, string> = {};
  let next = 0;
  async function worker() {
    while (next < batch.length && Date.now() - started < START_CUTOFF_MS) {
      const rec = batch[next++];
      try {
        const res = await runConversation(rec, { mode: body.mode, variant: body.variant, model, understander: body.mode === "rules" ? "none" : factory });
        if (body.grade && apiKey && rec.expect) {
          grades.set(
            rec.conversation_id,
            await gradeConversation(
              { id: rec.conversation_id, transcript: res.transcript, language: rec.language, script: rec.script, expect: rec.expect },
              { apiKey, fetchImpl: fetch, model },
            ),
          );
          // The same chat as a Guided brand would have sent it (the templates the model reworded).
          if (body.reply === "llm" && res.templateTranscript) {
            gradesGuided.set(
              rec.conversation_id,
              await gradeConversation(
                { id: rec.conversation_id, transcript: res.templateTranscript, language: rec.language, script: rec.script, expect: rec.expect },
                { apiKey, fetchImpl: fetch, model },
              ),
            );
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
  return noStore({
    split: body.split,
    mode: body.mode,
    variant: body.variant,
    model,
    offset: body.offset,
    total: all.length,
    next_offset: nextOffset < all.length ? nextOffset : null,
    pending_ids: pending,
    errors,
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
          ...(r.apologyOk !== undefined ? { reason: r.reason, split: r.split, script: r.script, apologyOk: r.apologyOk } : {}),
          ...(body.tx ? { transcript: r.transcript.map((l) => `${l.from === "bot" ? "B" : "C"}: ${l.text}`) } : {}),
          ...(grades.has(r.id) ? { grade: compactVerdict(grades.get(r.id)!) } : {}),
          ...(gradesGuided.has(r.id) ? { gradeGuided: compactVerdict(gradesGuided.get(r.id)!) } : {}),
        }))
      : ordered,
  });
}
