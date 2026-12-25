// The conductor's model call: one Sarvam chat completion that returns the turn as strict JSON
// (reply + language + one action). Transport follows llm.ts and compose.ts: same endpoint, model
// and price list, reasoning off, a JSON schema in response_format, usage reported per call so ops
// can show ₹ per conversation. The time budget is per channel (a caller can't wait in silence);
// one retry only if enough of the budget is left. Any failure returns null and the turn falls back.

import { z } from "zod";
import { DEFAULT_LLM_MODEL, llmCostInr, parseContent, SARVAM_URL, type LlmAttempt, type LlmUsage } from "../llm";
import type { Slot } from "../types";
import type { ConverseInput, Converser, ModelAction, ModelTurn } from "./contract";

/** Total time for one turn's model call, retry included. */
export const CONVERSE_BUDGET_MS = { chat: 4500, voice: 3500 } as const;
/** A retry is only started with at least this much of the budget left. */
const MIN_RETRY_MS = 1200;

const LANGS = ["en", "hi", "hinglish", "ta"] as const;
const KINDS = ["none", "propose_reattempt", "propose_address", "propose_prepaid", "propose_return", "confirm", "handoff", "opt_out", "close"] as const;
const nullableString = { type: ["string", "null"] } as const;

/** Strict schema: every field required (null where unused), nothing extra. */
export const CONVERSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "language", "action", "flags"],
  properties: {
    reply: { type: "string", description: "what to say to the customer, in their language and script; empty on confirm" },
    language: { type: "string", enum: [...LANGS] },
    action: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "date", "slot", "line1", "landmark", "city", "pincode", "reason"],
      properties: {
        kind: { type: "string", enum: [...KINDS] },
        date: { ...nullableString, description: "YYYY-MM-DD from the bookable list (propose_reattempt)" },
        slot: { type: ["string", "null"], enum: ["morning", "afternoon", "evening", null] },
        line1: nullableString,
        landmark: nullableString,
        city: nullableString,
        pincode: nullableString,
        reason: nullableString,
      },
    },
    flags: {
      type: "object",
      additionalProperties: false,
      required: ["declined_promise", "off_topic"],
      properties: {
        declined_promise: { type: "boolean", description: "true if they asked for a refund, discount, compensation, free delivery or an exact time and you declined" },
        off_topic: { type: "boolean", description: "true if their message was off-topic and you steered back to the delivery" },
      },
    },
  },
} as const;

/** The schema with some action kinds taken out (a retry after a refused confirm can't confirm again). */
export function schemaFor(forbid?: readonly string[]): typeof CONVERSE_SCHEMA {
  if (!forbid?.length) return CONVERSE_SCHEMA;
  const kinds = KINDS.filter((k) => !forbid.includes(k));
  const action = CONVERSE_SCHEMA.properties.action;
  return {
    ...CONVERSE_SCHEMA,
    properties: { ...CONVERSE_SCHEMA.properties, action: { ...action, properties: { ...action.properties, kind: { type: "string", enum: kinds } } } },
  } as unknown as typeof CONVERSE_SCHEMA;
}

const str = z.string().max(500).nullish();
const Answer = z.object({
  reply: z.string().max(2000),
  language: z.enum(LANGS),
  action: z.object({
    kind: z.enum(KINDS),
    date: str,
    slot: str,
    line1: str,
    landmark: str,
    city: str,
    pincode: str,
    reason: str,
  }),
  flags: z.object({ declined_promise: z.boolean().optional(), off_topic: z.boolean().optional() }).nullish(),
});

/** The model's text into a ModelTurn, or null when it isn't the schema. Missing fields become "" so the guard refuses them with a reason. */
export function parseModelTurn(content: string): ModelTurn | null {
  let json: unknown;
  try {
    json = parseContent(content);
  } catch {
    return null;
  }
  const r = Answer.safeParse(json);
  if (!r.success) return null;
  const a = r.data.action;
  const s = (v: string | null | undefined) => (v ?? "").trim();
  let action: ModelAction;
  switch (a.kind) {
    case "propose_reattempt":
      action = { kind: a.kind, date: s(a.date), slot: s(a.slot) as Slot };
      break;
    case "propose_address":
      action = { kind: a.kind, line1: s(a.line1), landmark: s(a.landmark) || null, city: s(a.city), pincode: s(a.pincode) };
      break;
    case "propose_return":
    case "handoff":
    case "close":
      action = { kind: a.kind, reason: s(a.reason) };
      break;
    default:
      action = { kind: a.kind };
  }
  const f = r.data.flags;
  return { reply: r.data.reply.trim(), language: r.data.language, action, flags: { declinedPromise: !!f?.declined_promise, offTopic: !!f?.off_topic } };
}

export interface ConverserOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  onAttempt?: (a: LlmAttempt) => void;
  budgetMs?: { chat: number; voice: number };
  /** Injected clock for latency and budget (defaults to performance.now). */
  clock?: () => number;
}

class Retryable extends Error {}

/** Sarvam chat models the conductor may run on (CONDUCTOR_MODEL env, or `cmodel` on the eval routes). */
export const CONDUCTOR_MODELS = [
  DEFAULT_LLM_MODEL,
  "deepseekv4.1-flash-1017",
  "deepseekv4.1-flash-1017-interactive",
  "glm5.3",
  "glm5.3-flash",
  "sarvam-105b",
  "sarvam-105b-conversations",
  "gemma4",
  "qwen38-27b",
] as const;

/** The conductor's model: an allowed explicit choice, else CONDUCTOR_MODEL, else LLM_MODEL, else the default. */
export function conductorModel(explicit?: string | null): string {
  const ok = (m: string | null | undefined): m is string => !!m && (CONDUCTOR_MODELS as readonly string[]).includes(m);
  if (ok(explicit)) return explicit;
  if (ok(process.env.CONDUCTOR_MODEL)) return process.env.CONDUCTOR_MODEL;
  return process.env.LLM_MODEL || DEFAULT_LLM_MODEL;
}

export function createSarvamConverser(opts: ConverserOptions): Converser {
  const model = opts.model ?? conductorModel();
  const doFetch = opts.fetchImpl ?? fetch;
  const budgets = opts.budgetMs ?? CONVERSE_BUDGET_MS;
  const clock = opts.clock ?? (() => performance.now());

  async function once(input: ConverseInput, attempt: number, timeoutMs: number): Promise<ModelTurn> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const started = clock();
    const system = input.feedback ? `${input.system}\n\nYOUR PREVIOUS ANSWER FOR THIS TURN WAS REFUSED: ${input.feedback} Answer this turn again, fixed.` : input.system;
    try {
      const res = await doFetch(SARVAM_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "api-subscription-key": opts.apiKey },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, ...input.messages],
          temperature: 0.3,
          max_tokens: input.channel === "voice" ? 300 : 450,
          reasoning_effort: "none",
          response_format: { type: "json_schema", json_schema: { name: "ndr_conductor_turn", strict: true, schema: schemaFor(input.forbid) } },
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // The provider's own error text (e.g. a model that rejects reasoning_effort), so the eval shows why.
        const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
        throw new Retryable(`LLM HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
      }
      const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const latencyMs = Math.round(clock() - started);
      const inputTokens = body.usage?.prompt_tokens ?? 0;
      const outputTokens = body.usage?.completion_tokens ?? 0;
      opts.onUsage?.({ model, inputTokens, outputTokens, costInr: llmCostInr(model, inputTokens, outputTokens), latencyMs });
      const content = body.choices?.[0]?.message?.content;
      const turn = content ? parseModelTurn(content) : null;
      opts.onAttempt?.({ ok: !!turn, attempt, latencyMs, ...(turn ? {} : { error: "bad_json" }) });
      if (!turn) throw new Retryable("bad_json");
      return turn;
    } catch (e) {
      if (!(e instanceof Retryable && e.message === "bad_json")) {
        const error = controller.signal.aborted ? "timeout" : e instanceof Error ? e.message.slice(0, 60) : "error";
        opts.onAttempt?.({ ok: false, attempt, latencyMs: Math.round(clock() - started), error });
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  return async (input) => {
    const budget = input.channel === "voice" ? budgets.voice : budgets.chat;
    const started = clock();
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = budget - (clock() - started);
      if (attempt > 1 && left < Math.min(MIN_RETRY_MS, budget / 2)) break;
      try {
        return await once(input, attempt, left);
      } catch {
        // falls through to the retry (or null)
      }
    }
    return null;
  };
}
