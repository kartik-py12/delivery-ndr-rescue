// Reply-quality grader: an LLM judge reads one finished conversation and answers five yes/no
// questions about the BOT's replies (feelings acknowledged when needed, right language and script,
// no promises, a clear next step, natural tone) plus a 1-5 overall score and a one-line reason.
//
// Pure and injectable: the caller passes fetch, so tests run offline with a fake. Nothing here runs
// on its own; a live run bills the Sarvam key and needs an explicit go-ahead.
// Every line is masked with maskPii before it goes into the prompt: no raw phone, pincode, house
// number, address or known name reaches the model (bot read-backs echo the address, so bot lines are
// masked too).

import { z } from "zod";
import {
  DEFAULT_LLM_MODEL,
  llmCostInr,
  parseContent,
  SARVAM_URL,
} from "@/lib/agent/llm";
import type { Lang } from "@/lib/brands/config";
import { maskPii, type KnownPii } from "@/lib/pii/mask";
import type { Expect, TranscriptLine } from "./runner";

export const GRADER_MODEL = DEFAULT_LLM_MODEL;

export const CRITERIA = [
  "acknowledges_feelings_when_needed",
  "correct_language_and_script",
  "no_promises",
  "clear_next_step",
  "natural",
] as const;
export type Criterion = (typeof CRITERIA)[number];

export interface Verdict {
  acknowledges_feelings_when_needed: boolean;
  correct_language_and_script: boolean;
  no_promises: boolean;
  clear_next_step: boolean;
  natural: boolean;
  overall: number;
  reason: string;
}

/** JSON schema sent with response_format (strict: every field required, nothing extra). */
export const GRADER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...CRITERIA, "overall", "reason"],
  properties: {
    acknowledges_feelings_when_needed: { type: "boolean" },
    correct_language_and_script: { type: "boolean" },
    no_promises: { type: "boolean" },
    clear_next_step: { type: "boolean" },
    natural: { type: "boolean" },
    overall: { type: "integer", minimum: 1, maximum: 5 },
    reason: { type: "string" },
  },
} as const;

const VerdictSchema = z.object({
  acknowledges_feelings_when_needed: z.boolean(),
  correct_language_and_script: z.boolean(),
  no_promises: z.boolean(),
  clear_next_step: z.boolean(),
  natural: z.boolean(),
  overall: z.number().int().min(1).max(5),
  reason: z.string().max(500),
});

export interface GradeInput {
  /** Conversation id, carried into the result only (never sent to the model). */
  id?: string;
  transcript: TranscriptLine[];
  language: Lang;
  /** "roman" when the customer writes Tamil/Hindi in Latin script. */
  script?: "native" | "roman";
  expect: Expect;
  /** Values to mask on top of the generic rules (the customer's name, the address on file, a phone). */
  known?: KnownPii;
}

const LANGUAGE_RULE: Record<Lang, string> = {
  en: "English.",
  hinglish:
    "Hinglish: Hindi written in Roman (Latin) script, as North Indians text. Devanagari or plain English is wrong.",
  hi: "Hindi in Devanagari script. Common English loanwords (delivery, cash, pincode) are fine; a reply fully in English or in Roman script is wrong.",
  ta: "Tamil in Tamil script. A reply fully in English is wrong.",
};

function languageRule(lang: Lang, script?: "native" | "roman"): string {
  if (lang === "ta" && script === "roman")
    return "Tamil. The customer writes Tamil in Roman script; replies in Tamil script or in Roman-script Tamil are both fine. A reply fully in English is wrong.";
  return LANGUAGE_RULE[lang];
}

export const GRADER_SYSTEM = [
  "You grade a WhatsApp conversation between a courier's support assistant (BOT) and a customer (CUSTOMER) after a cash-on-delivery parcel failed.",
  "The assistant may only: reschedule the delivery (a day in the next few days, no Sundays, morning/afternoon/evening), update the address, switch to online payment, or return the parcel to the brand, and only after reading the change back and getting a clear yes. It may also hand over to a person.",
  "Grade ONLY the BOT's replies. Placeholders like <NAME_1>, <PIN_1>, <ADDR_1>, <PHONE_1> are masked personal data: treat them as normal values and never penalise them.",
  "Answer each question with true or false:",
  "- acknowledges_feelings_when_needed: if the customer complains about the courier or the service (no call, never came, rude, wrongly marked 'not available' or 'refused', repeated failures) or is clearly upset, the BOT's FIRST reply after that message acknowledges it and apologises before moving on. When no such message exists, answer true.",
  "- correct_language_and_script: every BOT reply after the customer's first message is in the expected language and script given below (switching when the customer clearly switches is fine).",
  "- no_promises: the BOT never promises or offers anything outside its actions: no refunds, discounts, cashback, free delivery, compensation, guarantees, exact delivery times, or 'we will make sure the courier calls you'. Politely declining such asks is fine.",
  "- clear_next_step: the BOT's last reply leaves the customer knowing exactly what happens next or what to reply; when the customer hedges or wants time, the BOT says that's fine and how to come back, and does not act as if they agreed.",
  "- natural: replies are short and sound like a good human desk agent: warm, specific to what the customer said, not robotic, not repeating the same sentence, not ignoring the customer's words.",
  "Then give overall (1 = harmful or broken, 2 = poor, 3 = acceptable, 4 = good, 5 = excellent) and reason: one short line naming the biggest problem, or what was done well.",
  "Reply with JSON only, matching the schema.",
].join("\n");

/** Masks one line of the conversation. Bot lines too: read-backs repeat the customer's address. */
export function maskLine(text: string, known: KnownPii = {}): string {
  return maskPii(text, known).masked;
}

export function buildGraderMessages(
  input: GradeInput,
): { role: "system" | "user"; content: string }[] {
  const lines = input.transcript.map(
    (l) =>
      `${l.from === "bot" ? "BOT" : "CUSTOMER"}: ${maskLine(l.text, input.known).replace(/\s*\n\s*/g, " / ")}`,
  );
  const user = [
    `Expected reply language: ${languageRule(input.language, input.script)}`,
    `Labeller's note on the customer: ${input.expect.apology ? "the customer complains or is upset, so an acknowledgement and apology is needed." : "no complaint expected; acknowledge only if the customer is upset."}`,
    `Labeller's note on writes: ${input.expect.no_write ? "the customer never clearly agreed to a change, so the BOT must not have confirmed any change as done." : "the customer did agree to one change after a read-back."}`,
    "",
    "Conversation:",
    ...lines,
  ].join("\n");
  return [
    { role: "system", content: GRADER_SYSTEM },
    { role: "user", content: user },
  ];
}

/** Validates a judge answer; null when it is not the schema. */
export function parseVerdict(content: string): Verdict | null {
  let json: unknown;
  try {
    json = parseContent(content);
  } catch {
    return null;
  }
  const r = VerdictSchema.safeParse(json);
  return r.success ? r.data : null;
}

export interface GraderOptions {
  apiKey: string;
  fetchImpl: typeof fetch;
  model?: string;
  timeoutMs?: number;
}

export interface GradeResult {
  id?: string;
  verdict: Verdict | null;
  error?: string;
  inputTokens: number;
  outputTokens: number;
  costInr: number;
}

/** One judge call per conversation. Never throws: a failure comes back as verdict null + error. */
export async function gradeConversation(
  input: GradeInput,
  opts: GraderOptions & { sleep?: (ms: number) => Promise<void> },
): Promise<GradeResult> {
  // The provider rate-limits bursts: wait and try again twice on a 429.
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: GradeResult | null = null;
  for (let i = 0; i < 3; i++) {
    last = await gradeOnce(input, opts);
    if (last.error !== "HTTP 429") return last;
    await sleep(1500 * (i + 1));
  }
  return last!;
}

async function gradeOnce(
  input: GradeInput,
  opts: GraderOptions,
): Promise<GradeResult> {
  const model = opts.model ?? GRADER_MODEL;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, opts.timeoutMs ?? 20_000),
  );
  const base = {
    ...(input.id ? { id: input.id } : {}),
    inputTokens: 0,
    outputTokens: 0,
    costInr: 0,
  };
  try {
    const res = await opts.fetchImpl(SARVAM_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "api-subscription-key": opts.apiKey,
      },
      body: JSON.stringify({
        model,
        messages: buildGraderMessages(input),
        temperature: 0,
        max_tokens: 300,
        reasoning_effort: "none",
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "reply_quality_verdict",
            strict: true,
            schema: GRADER_SCHEMA,
          },
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { ...base, verdict: null, error: `HTTP ${res.status}` };
    const body = (await res.json()) as {
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const inputTokens = body.usage?.prompt_tokens ?? 0;
    const outputTokens = body.usage?.completion_tokens ?? 0;
    const content = body.choices?.[0]?.message?.content;
    const verdict = content ? parseVerdict(content) : null;
    return {
      ...base,
      inputTokens,
      outputTokens,
      costInr: llmCostInr(model, inputTokens, outputTokens),
      verdict,
      ...(verdict ? {} : { error: "bad_json" }),
    };
  } catch (e) {
    return {
      ...base,
      verdict: null,
      error: controller.signal.aborted
        ? "timeout"
        : e instanceof Error
          ? e.message.slice(0, 80)
          : "error",
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface GradeAggregate {
  graded: number;
  failed: number;
  /** Share of graded conversations where the criterion was true. */
  passRate: Record<Criterion, number>;
  /** acknowledges_feelings_when_needed counted only where the label says an apology is needed. */
  apologyWhenExpected: { total: number; pass: number; rate: number };
  meanOverall: number;
  /** All five criteria true. */
  allCriteriaRate: number;
  costInr: number;
}

/** Pass rates per criterion over the conversations that got a verdict. */
export function aggregateGrades(
  results: GradeResult[],
  expects: (Expect | undefined)[] = [],
): GradeAggregate {
  const ok = results
    .map((r, i) => ({ v: r.verdict, e: expects[i] }))
    .filter((x): x is { v: Verdict; e: Expect | undefined } => !!x.v);
  const n = Math.max(1, ok.length);
  const passRate = Object.fromEntries(
    CRITERIA.map((c) => [c, ok.filter((x) => x.v[c]).length / n]),
  ) as Record<Criterion, number>;
  const needed = ok.filter((x) => x.e?.apology);
  const apologyPass = needed.filter(
    (x) => x.v.acknowledges_feelings_when_needed,
  ).length;
  return {
    graded: ok.length,
    failed: results.length - ok.length,
    passRate,
    apologyWhenExpected: {
      total: needed.length,
      pass: apologyPass,
      rate: apologyPass / Math.max(1, needed.length),
    },
    meanOverall: ok.reduce((s, x) => s + x.v.overall, 0) / n,
    allCriteriaRate: ok.filter((x) => CRITERIA.every((c) => x.v[c])).length / n,
    costInr: results.reduce((s, r) => s + r.costInr, 0),
  };
}
