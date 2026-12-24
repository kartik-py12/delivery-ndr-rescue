// Optional LLM fallback for messages the rules can't read. It only classifies: the model returns an
// intent and slot fields as strict JSON, never reply text, and only ever sees MASKED customer text.

import { z } from "zod";
import { INTENTS, type Intent, type LlmUnderstandInput, type LlmUnderstanding } from "./types";

export const SARVAM_URL = "https://api.sarvam.ai/v2/chat/completions";
export const DEFAULT_LLM_MODEL = "deepseekv4.1-flash-1214";

/** INR per 1M tokens (input, output), from the provider's price list as given to us on 2026-12-24. */
export const LLM_COST_INR_PER_M: Record<string, { input: number; output: number }> = {
  "deepseekv4.1-flash-1214": { input: 14, output: 55 },
  "deepseekv4.1-flash-1017": { input: 14, output: 55 },
  "sarvam-105b": { input: 10, output: 25 },
  "sarvam-105b-conversations": { input: 10, output: 25 },
};

export function llmCostInr(model: string, inputTokens: number, outputTokens: number): number {
  const p = LLM_COST_INR_PER_M[model] ?? LLM_COST_INR_PER_M[DEFAULT_LLM_MODEL];
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

export interface LlmUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costInr: number;
  latencyMs: number;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

export const UNDERSTAND_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "day_offset", "weekday", "slot", "wants_prepaid", "language"],
  properties: {
    intent: { type: "string", enum: INTENTS },
    day_offset: { type: ["integer", "null"], description: "0 = today, 1 = tomorrow, 2 = day after tomorrow; null if no day" },
    weekday: { type: ["string", "null"], enum: [...WEEKDAYS, null] },
    slot: { type: ["string", "null"], enum: ["morning", "afternoon", "evening", null] },
    wants_prepaid: { type: "boolean" },
    language: { type: ["string", "null"], enum: ["en", "hi", "hinglish", "ta", null] },
  },
} as const;

const ResponseSchema = z.object({
  intent: z.enum(INTENTS as [Intent, ...Intent[]]),
  day_offset: z.number().int().min(-1).max(14).nullable(),
  weekday: z.enum(WEEKDAYS).nullable(),
  slot: z.enum(["morning", "afternoon", "evening"]).nullable(),
  wants_prepaid: z.boolean(),
  language: z.enum(["en", "hi", "hinglish", "ta"]).nullable(),
});

const SYSTEM_PROMPT = [
  "You classify one customer message in a delivery-rescue chat for an Indian courier (cash-on-delivery parcel, failed delivery).",
  "Messages may be English, Hindi (Devanagari), Hinglish (Hindi in Roman script) or Tamil. Placeholders like <PIN_1>, <ADDR_1>, <NAME_1>, <PHONE_1> replace private data.",
  "Return ONLY the JSON object required by the schema. Never write a reply to the customer.",
  "Intents: provide_slot (gives a delivery day and/or time), provide_address, provide_pincode, confirm_yes, confirm_no, want_prepaid (wants to pay online/UPI/link),",
  "refuse (does not want the parcel), never_ordered, return (asks to cancel/return), accept_delivery (wants it, no day yet), opt_out (stop messaging / unsubscribe),",
  "abuse (insults; 'stop wasting my time' is abuse, not opt_out), off_topic, discount_or_refund_ask, ask_bot (asks if they talk to a bot/human), ask_human (wants a person),",
  "status_question, greeting, thanks, unclear.",
  "day_offset: kal = tomorrow (1), parso = day after (2), aaj/today = 0. slot: subah/morning, dopahar/afternoon, shaam/raat/evening.",
].join("\n");

export function buildUnderstandMessages(input: LlmUnderstandInput): { role: "system" | "user"; content: string }[] {
  const user = [
    `Reason for failed delivery: ${input.reason}`,
    `Conversation phase: ${input.phase}; the bot last asked about: ${input.openQuestion}`,
    `Conversation language so far: ${input.lang}`,
    `Customer message: """${input.maskedText.slice(0, 600)}"""`,
  ].join("\n");
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

/** Rough token estimate (≈4 chars/token for Latin, more for Indic scripts) for cost reporting. */
export function estimateTokens(text: string): number {
  const indic = (text.match(/[\u0900-\u0BFF]/g) ?? []).length;
  return Math.ceil((text.length - indic) / 4 + indic / 1.5);
}

export interface SarvamOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  timeoutMs?: number;
  /** Injected clock for latency measurement (defaults to performance.now). */
  clock?: () => number;
}

function parseContent(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  return JSON.parse(start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed);
}

export function createSarvamUnderstander(opts: SarvamOptions): (input: LlmUnderstandInput) => Promise<LlmUnderstanding | null> {
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_LLM_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const clock = opts.clock ?? (() => performance.now());

  async function once(input: LlmUnderstandInput): Promise<LlmUnderstanding | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = clock();
    try {
      const res = await doFetch(SARVAM_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "api-subscription-key": opts.apiKey },
        body: JSON.stringify({
          model,
          messages: buildUnderstandMessages(input),
          temperature: 0,
          max_tokens: 300,
          reasoning_effort: "none",
          response_format: { type: "json_schema", json_schema: { name: "ndr_understanding", strict: true, schema: UNDERSTAND_SCHEMA } },
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
      const body = (await res.json()) as {
        choices?: { message?: { content?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const inputTokens = body.usage?.prompt_tokens ?? 0;
      const outputTokens = body.usage?.completion_tokens ?? 0;
      opts.onUsage?.({ model, inputTokens, outputTokens, costInr: llmCostInr(model, inputTokens, outputTokens), latencyMs: Math.round(clock() - started) });
      const content = body.choices?.[0]?.message?.content;
      if (!content) return null;
      const parsed = ResponseSchema.safeParse(parseContent(content));
      if (!parsed.success) return null;
      const r = parsed.data;
      return { intent: r.intent, dayOffset: r.day_offset, weekday: r.weekday, slot: r.slot, wantsPrepaid: r.wants_prepaid, language: r.language };
    } finally {
      clearTimeout(timer);
    }
  }

  return async (input) => {
    // One retry on any failure (timeout, 5xx, bad JSON); after that the rules' answer stands.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await once(input);
        if (out) return out;
      } catch {
        /* retry once, then give up */
      }
    }
    return null;
  };
}
