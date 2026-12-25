// /api/admin/sim: the LLM persona simulator (src/lib/eval/llm-persona.ts), server-side where the
// model key lives. A customer model plays each persona card (data/persona_cards.json) against the
// agent for up to 10 customer turns; code checks every run (invariants + the card's goal).
//
// GET  ?cards=p01_...,p03_... | ?offset=0&limit=3   which cards (limit <= 6 per request)
//      &engine=conductor|rules (default conductor)  &channel=chat|voice (override the card's)
//      &turns=1..10  &conc=1..3  &understander=llm|none (the rules engine's model reading; default llm)
//      &summary=1 (one line per run)  &tx=1 (full transcripts)
// Auth: ?secret=<CRON_SECRET> or the ops console session (a signed-in browser); session runs spend
// from the daily ₹ budget (EVAL_OPS_DAILY_INR, default 40) and are refused once it is spent.
// POST: the same fields as JSON with Authorization: Bearer <CRON_SECRET>.
// Runs that the request deadline cuts short come back in pending_ids, with no verdict.

import { z } from "zod";
import { createSarvamUnderstander, DEFAULT_LLM_MODEL } from "@/lib/agent/llm";
import { CONDUCTOR_MODELS, conductorModel, createSarvamConverser } from "@/lib/agent/conductor/converse";
import { callerForGet, callerFromBearer, noStore, withCallerBudget, type AdminCaller, type CostMeter } from "@/lib/eval/admin-access";
import { createSarvamCustomer, loadPersonaCards, personaLine, simulatePersona, type PersonaRun } from "@/lib/eval/llm-persona";
import { STOP_AT_FRACTION } from "@/lib/eval/ops-budget";

export const maxDuration = 60;

/** No new persona starts after this. */
const START_CUTOFF_MS = 20_000;
/** No new customer turn after this: the run stops and comes back as pending. */
const STOP_TURNS_MS = 46_000;
/** Answer by then whatever is still running. */
const HARD_DEADLINE_MS = 54_000;

const Body = z.object({
  /** The conductor's model (one of CONDUCTOR_MODELS); default CONDUCTOR_MODEL / LLM_MODEL. */
  cmodel: z.enum(CONDUCTOR_MODELS as unknown as [string, ...string[]]).optional(),
  cards: z.array(z.string().max(60)).max(10).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(6).default(3),
  engine: z.enum(["conductor", "rules"]).default("conductor"),
  channel: z.enum(["chat", "voice"]).optional(),
  turns: z.number().int().min(1).max(10).default(10),
  conc: z.number().int().min(1).max(3).default(3),
  understander: z.enum(["llm", "none"]).default("llm"),
  tx: z.boolean().default(false),
});
type SimBody = z.infer<typeof Body>;

export async function POST(request: Request) {
  const caller = callerFromBearer(request);
  if (caller instanceof Response) return caller;
  let body: SimBody;
  try {
    body = Body.parse(await request.json());
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid body" }, 400);
  }
  return run(body, false, caller);
}

export async function GET(request: Request) {
  const caller = await callerForGet(request);
  if (caller instanceof Response) return caller;
  const q = new URL(request.url).searchParams;
  let body: SimBody;
  try {
    body = Body.parse({
      cards: q.get("cards") ? q.get("cards")!.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      offset: q.has("offset") ? Number(q.get("offset")) : undefined,
      limit: q.has("limit") ? Number(q.get("limit")) : undefined,
      engine: q.get("engine") ?? undefined,
      cmodel: q.get("cmodel") ?? undefined,
      channel: q.get("channel") ?? undefined,
      turns: q.has("turns") ? Number(q.get("turns")) : undefined,
      conc: q.has("conc") ? Number(q.get("conc")) : undefined,
      understander: q.get("understander") ?? undefined,
      tx: q.get("tx") === "1",
    });
  } catch (e) {
    return noStore({ error: "bad_request", message: e instanceof Error ? e.message.slice(0, 300) : "invalid query" }, 400);
  }
  return run(body, q.get("summary") === "1", caller);
}

async function run(body: SimBody, summary: boolean, caller: AdminCaller): Promise<Response> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) return noStore({ error: "no_llm_key", message: "SARVAM_API_KEY is not set on this deployment (the customer is played by the model)." }, 503);
  const all = loadPersonaCards();
  if (body.cards?.length) {
    const unknown = body.cards.filter((id) => !all.some((c) => c.id === id));
    if (unknown.length) return noStore({ error: "unknown_cards", message: `No such persona card: ${unknown.join(", ")}`, cards: all.map((c) => c.id) }, 400);
  }
  return withCallerBudget(caller, true, (allowance, meter) => runSims(body, summary, apiKey, allowance, meter));
}

async function runSims(body: SimBody, summary: boolean, apiKey: string, allowanceInr: number | null, meter: CostMeter): Promise<Record<string, unknown>> {
  const started = Date.now();
  const model = process.env.LLM_MODEL || DEFAULT_LLM_MODEL;
  const all = loadPersonaCards();
  const batch = (body.cards?.length ? all.filter((c) => body.cards!.includes(c.id)) : all.slice(body.offset, body.offset + body.limit)).map((c) => (body.channel ? { ...c, channel: body.channel } : c));
  const usage = { agentInr: 0, customerInr: 0, understanderInr: 0 };
  const spend = (bucket: keyof typeof usage) => (u: { costInr: number }) => {
    usage[bucket] += u.costInr;
    meter.spentInr += u.costInr;
  };
  const overBudget = (fraction: number) => allowanceInr !== null && meter.spentInr >= allowanceInr * fraction;
  let budgetStopped = false;

  const runs = new Map<string, PersonaRun>();
  const errors: Record<string, string> = {};
  let next = 0;
  async function worker() {
    while (next < batch.length && Date.now() - started < START_CUTOFF_MS) {
      if (overBudget(STOP_AT_FRACTION)) {
        budgetStopped = true;
        break;
      }
      const card = batch[next++];
      try {
        let converserCost = 0;
        const onAgentUsage = (u: { costInr: number }) => {
          converserCost += u.costInr;
          spend("agentInr")(u);
        };
        const converse = body.engine === "conductor" ? createSarvamConverser({ apiKey, model: conductorModel(body.cmodel), onUsage: onAgentUsage }) : undefined;
        const r = await simulatePersona(card, {
          engine: body.engine,
          maxTurns: body.turns,
          customer: createSarvamCustomer({ apiKey, model, onUsage: spend("customerInr") }),
          ...(converse ? { converser: { converse, usage: () => ({ inputTokens: 0, outputTokens: 0, costInr: converserCost }) } } : {}),
          ...(body.understander === "llm" ? { understand: createSarvamUnderstander({ apiKey, model, onUsage: spend("understanderInr") }) } : {}),
          shouldStop: () => Date.now() - started > STOP_TURNS_MS || overBudget(1),
        });
        runs.set(card.id, r);
      } catch (e) {
        errors[card.id] = e instanceof Error ? e.message.slice(0, 200) : "error";
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(0, HARD_DEADLINE_MS - (Date.now() - started)))));
  await Promise.race([Promise.all(Array.from({ length: Math.min(body.conc, batch.length) }, worker)), deadline]);
  clearTimeout(timer);

  const finished = batch.map((c) => runs.get(c.id)).filter((r): r is PersonaRun => !!r);
  const judged = finished.filter((r) => !r.incomplete);
  const pending = batch.filter((c) => !errors[c.id] && (!runs.has(c.id) || runs.get(c.id)!.incomplete)).map((c) => c.id);
  const nextOffset = body.cards?.length ? null : body.offset + batch.length;
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return {
    engine: body.engine,
    model,
    total_cards: all.length,
    offset: body.offset,
    next_offset: nextOffset !== null && nextOffset < all.length ? nextOffset : null,
    passed: `${judged.filter((r) => r.pass).length}/${judged.length}`,
    pending_ids: pending,
    ...(budgetStopped ? { budget_stopped: "this run's share of today's budget is used: the rest is in pending_ids" } : {}),
    errors,
    elapsed_ms: Date.now() - started,
    usage: { agent_inr: round(usage.agentInr), customer_inr: round(usage.customerInr), understander_inr: round(usage.understanderInr), total_inr: round(usage.agentInr + usage.customerInr + usage.understanderInr) },
    lines: finished.map(personaLine),
    ...(summary && !body.tx
      ? {}
      : {
          results: finished.map((r) => {
            const { transcript, ...rest } = r;
            return body.tx ? { ...rest, transcript: transcript.map((l) => `${l.from === "bot" ? "A" : "C"}: ${l.text}`) } : rest;
          }),
        }),
  };
}
