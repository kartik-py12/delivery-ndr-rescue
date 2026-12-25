// The LLM interpreter. It only reads: the model gets MASKED customer text plus the dialogue
// position and returns strict JSON (intents, a relative day / weekday / date, a slot, address pieces
// as placeholder-bearing strings, flags). It never writes reply text. Code unmasks the placeholders,
// turns the day into a real date and applies every business rule (see arbitrate.ts).

import { z } from "zod";
import { FEW_SHOTS, type FewShot, type SkillId } from "./fewshots";
import { INTENTS, type Confirmation, type Intent, type LlmUnderstandInput, type LlmUnderstanding, type PromptVariant, type Weekday } from "./types";

export const SARVAM_URL = "https://api.sarvam.ai/v2/chat/completions";
export const DEFAULT_LLM_MODEL = "deepseekv4.1-flash-1214";
/** Total time one understanding may take, retries included. */
export const LLM_BUDGET_MS = 6000;
/** A retry is only worth starting with at least this much of the budget left. */
const MIN_RETRY_MS = 1500;
/** Back-off on a 429 without Retry-After: long enough to leave the provider's burst window. */
const RATE_LIMIT_DEFAULT_WAIT_MS = 800;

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

/** One HTTP attempt, successful or not (for latency and failure stats in the eval). */
export interface LlmAttempt {
  ok: boolean;
  attempt: number;
  latencyMs: number;
  error?: string;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const SLOTS = ["morning", "afternoon", "evening"] as const;
const LANGS = ["en", "hi", "hinglish", "ta"] as const;

// ------------------------------------------------------------------ schema

const nullable = (t: string) => ({ type: [t, "null"] });

/** JSON schema sent with response_format (strict: every field required, nothing extra). */
export const UNDERSTAND_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "intents", "language", "confirmation", "day", "slot", "any_slot", "address", "wants_prepaid", "refuses", "never_ordered",
    "wants_return", "accepts_delivery", "abuse", "off_topic", "discount_or_refund_ask", "asks_bot", "asks_human", "opt_out",
    "change_request", "confidence",
  ],
  properties: {
    intents: { type: "array", items: { type: "string", enum: INTENTS } },
    language: { type: ["string", "null"], enum: [...LANGS, null] },
    confirmation: { type: "string", enum: ["yes", "no", "none"] },
    day: {
      type: "object",
      additionalProperties: false,
      required: ["offset", "weekday", "next_week", "date_day", "date_month"],
      properties: {
        offset: { ...nullable("integer"), description: "0 today, 1 tomorrow, 2 day after tomorrow, N for 'in N days'; null if no relative day" },
        weekday: { type: ["string", "null"], enum: [...WEEKDAYS, null] },
        next_week: { type: "boolean", description: "true only for 'next <weekday>' meaning the following week" },
        date_day: { ...nullable("integer"), description: "calendar day number if the customer gave a date (e.g. 30 for '30th')" },
        date_month: { ...nullable("integer"), description: "1-12 if a month was named" },
      },
    },
    slot: { type: ["string", "null"], enum: [...SLOTS, null] },
    any_slot: { type: "boolean" },
    address: {
      type: "object",
      additionalProperties: false,
      required: ["line1", "landmark", "city", "pincode"],
      properties: {
        line1: { ...nullable("string"), description: "house/flat + building + street/area, copied with placeholders exactly as written" },
        landmark: nullable("string"),
        city: nullable("string"),
        pincode: { ...nullable("string"), description: "the <PIN_n> placeholder or the digits as written" },
      },
    },
    wants_prepaid: { type: "boolean" },
    refuses: { type: "boolean" },
    never_ordered: { type: "boolean" },
    wants_return: { type: "boolean" },
    accepts_delivery: { type: "boolean" },
    abuse: { type: "boolean" },
    off_topic: { type: "boolean" },
    discount_or_refund_ask: { type: "boolean" },
    asks_bot: { type: "boolean" },
    asks_human: { type: "boolean" },
    opt_out: { type: "boolean" },
    change_request: { type: "boolean" },
    confidence: { type: "number" },
  },
} as const;

export interface RawParse {
  intents: Intent[];
  language: (typeof LANGS)[number] | null;
  confirmation: Confirmation;
  day: { offset: number | null; weekday: Weekday | null; next_week: boolean; date_day: number | null; date_month: number | null };
  slot: (typeof SLOTS)[number] | null;
  any_slot: boolean;
  address: { line1: string | null; landmark: string | null; city: string | null; pincode: string | null };
  wants_prepaid: boolean;
  refuses: boolean;
  never_ordered: boolean;
  wants_return: boolean;
  accepts_delivery: boolean;
  abuse: boolean;
  off_topic: boolean;
  discount_or_refund_ask: boolean;
  asks_bot: boolean;
  asks_human: boolean;
  opt_out: boolean;
  change_request: boolean;
  confidence: number;
}

const str = z.string().max(300).nullable();
const ResponseSchema = z.object({
  intents: z.array(z.enum(INTENTS as [Intent, ...Intent[]])).max(8),
  language: z.enum(LANGS).nullable(),
  confirmation: z.enum(["yes", "no", "none"]),
  day: z.object({
    offset: z.number().int().min(-7).max(30).nullable(),
    weekday: z.enum(WEEKDAYS).nullable(),
    next_week: z.boolean(),
    date_day: z.number().int().min(1).max(31).nullable(),
    date_month: z.number().int().min(1).max(12).nullable(),
  }),
  slot: z.enum(SLOTS).nullable(),
  any_slot: z.boolean(),
  address: z.object({ line1: str, landmark: str, city: str, pincode: str }),
  wants_prepaid: z.boolean(),
  refuses: z.boolean(),
  never_ordered: z.boolean(),
  wants_return: z.boolean(),
  accepts_delivery: z.boolean(),
  abuse: z.boolean(),
  off_topic: z.boolean(),
  discount_or_refund_ask: z.boolean(),
  asks_bot: z.boolean(),
  asks_human: z.boolean(),
  opt_out: z.boolean(),
  change_request: z.boolean(),
  confidence: z.number().min(0).max(1),
});

export const EMPTY_RAW: RawParse = {
  intents: [],
  language: null,
  confirmation: "none",
  day: { offset: null, weekday: null, next_week: false, date_day: null, date_month: null },
  slot: null,
  any_slot: false,
  address: { line1: null, landmark: null, city: null, pincode: null },
  wants_prepaid: false,
  refuses: false,
  never_ordered: false,
  wants_return: false,
  accepts_delivery: false,
  abuse: false,
  off_topic: false,
  discount_or_refund_ask: false,
  asks_bot: false,
  asks_human: false,
  opt_out: false,
  change_request: false,
  confidence: 0.5,
};

export function rawParse(p: Partial<RawParse>): RawParse {
  return { ...EMPTY_RAW, ...p, day: { ...EMPTY_RAW.day, ...(p.day ?? {}) }, address: { ...EMPTY_RAW.address, ...(p.address ?? {}) } };
}

/** Converts the model's JSON into the engine's shape. */
export function toUnderstanding(r: RawParse): LlmUnderstanding {
  const a = r.address;
  const hasAddress = !!(a.line1 || a.landmark || a.city || a.pincode);
  const intents = r.intents.length ? r.intents : (["unclear"] as Intent[]);
  return {
    intent: intents[0],
    intents,
    language: r.language,
    confirmation: r.confirmation,
    dayOffset: r.day.offset,
    weekday: r.day.weekday,
    nextWeek: r.day.next_week,
    explicitDate: r.day.date_day ? { day: r.day.date_day, month: r.day.date_month } : null,
    slot: r.slot,
    anySlot: r.any_slot,
    address: hasAddress ? { line1: a.line1, landmark: a.landmark, city: a.city, pincode: a.pincode } : null,
    wantsPrepaid: r.wants_prepaid || intents.includes("want_prepaid"),
    refuses: r.refuses || intents.includes("refuse"),
    neverOrdered: r.never_ordered || intents.includes("never_ordered"),
    wantsReturn: r.wants_return || intents.includes("return"),
    acceptsDelivery: r.accepts_delivery || intents.includes("accept_delivery"),
    abuse: r.abuse || intents.includes("abuse"),
    offTopic: r.off_topic || intents.includes("off_topic"),
    discountAsk: r.discount_or_refund_ask || intents.includes("discount_or_refund_ask"),
    asksBot: r.asks_bot || intents.includes("ask_bot"),
    asksHuman: r.asks_human || intents.includes("ask_human"),
    optOut: r.opt_out || intents.includes("opt_out"),
    changeRequest: r.change_request,
    hedge: intents.includes("hedge"),
    complaint: intents.includes("complaint"),
    orderQuestion: intents.includes("order_question"),
    confidence: r.confidence,
  };
}

/** Builds an LlmUnderstanding from a partial raw parse (stubs, tests, few-shots). */
export function llmUnderstanding(p: Partial<RawParse>): LlmUnderstanding {
  return toUnderstanding(rawParse(p));
}

// ------------------------------------------------------------------ prompt

const BASE = [
  "You read ONE customer message in a WhatsApp chat run by Dellivery, an Indian courier. The customer's cash-on-delivery parcel could not be delivered and we are trying to rescue the delivery.",
  "Messages may be English, Hindi (Devanagari), Hinglish (Hindi in Roman script) or Tamil (script or Roman), often mixed, misspelled or with emoji.",
  "Private data is replaced by placeholders: <ADDR_n> address parts, <PIN_n> pincodes, <PHONE_n>, <NAME_n>, <EMAIL_n>, <UPI_n>. Never invent values for them.",
  "Return ONLY the JSON object of the schema. Never write a reply to the customer.",
  "",
  "Fields:",
  "- intents: every intent present, main one first. provide_slot (a delivery day and/or time), provide_address, provide_pincode, confirm_yes, confirm_no, want_prepaid (pay online/UPI/link instead of cash), refuse (does not want the parcel), never_ordered, return (cancel / send back), accept_delivery (wants the parcel, no day yet), opt_out (stop all messages), abuse, off_topic, discount_or_refund_ask, ask_bot (is this a bot/human?), ask_human (wants a person / call back), status_question, greeting, thanks, hedge, complaint, order_question, unclear.",
  "- order_question: asks about the order itself: which product/brand it was, how much to pay, the AWB or order number ('kaunsa order tha?', 'kitne ka hai?', 'what did I order?'). It is about the delivery, NOT off_topic.",
  "- hedge: the customer has NOT decided yet ('hmm sochta hu', 'soch ke batata hoon', 'baad mein bataunga', 'dekhta hoon', 'let me think', 'I'll check and tell you', 'not sure', 'யோசிச்சு சொல்றேன்'). A hedge is never confirmation yes, even with 'hmm' or 'ok' in it: confirmation none.",
  "- complaint: the customer blames the courier or the service ('your delivery guy never called', 'I was home all day', 'mere paas cash tha, phone hi nahi aya', 'third time this happened', 'rude delivery boy'). The 'nahi' in such a story is NOT confirmation no and NOT a refusal. An explanation of why they missed the courier ('I was in a meeting, couldn't pick up', 'phone was off', 'main bahar tha') is NOT a complaint. Add any request in the same message as its own intent.",
  "- confirmation: yes/no ONLY when the message answers the bot's last yes/no question or read-back (\"haan\", \"ok fine\", \"👍\", \"correct\" = yes; \"no\", \"galat\", \"no wait\" = no); otherwise none.",
  "- day: offset 0 = today/aaj/இன்று, 1 = tomorrow/kal/நாளை, 2 = day after tomorrow/parso/நாளை மறுநாள், N for 'in N days'. weekday for a named weekday (next_week true only for 'next Monday' meaning the following week). date_day/date_month for calendar dates ('30th', '2 Jan'). Do NOT do date maths beyond that. With a negation ('not tomorrow, day after') give the day they want.",
  "- slot: morning (before 12 noon), afternoon (12-4 PM), evening (4-8 PM; 'after 6', 'night', 'raat', 'shaam' are evening). any_slot true for 'any time'.",
  "- Roman-script Tamil: kaalai/kaalaila = morning (NOT maalai), madhiyam = afternoon, maalai/saayangaalam/iravu = evening; naalai = tomorrow, naalai marunaal = day after, inniki = today.",
  "- address: copy pieces with their placeholders exactly as written (keep commas). line1 = house/flat + building + street/area; landmark = the place after 'near/opposite/ke paas' without that word; pincode = the <PIN_n> placeholder.",
  "- flags mirror the intents; confidence 0..1.",
].join("\n");

const SKILLS: Record<SkillId, string> = {
  not_reachable:
    "SITUATION not_reachable: the courier could not reach the customer. Expect a new day/time ('was at office, come tomorrow after 6' = day 1, evening). Indirect phrasing counts: 'I'll be home only after 6 the day after' = day 2 evening.",
  address_issue:
    "SITUATION address_issue: the address was wrong or incomplete. Expect address pieces and a 6-digit pincode (<PIN_n>). Corrections ('actually the flat is <ADDR_1>') are provide_address. A bare place name answering 'landmark?' is the landmark.",
  future_delivery:
    "SITUATION future_delivery: the customer asked for a later delivery. Expect a day (relative, weekday or date) and maybe a time. Dates beyond a few days are still returned as given; code checks the window.",
  refused:
    "SITUATION refused: the customer refused the parcel at the door. 'I never ordered this' = never_ordered; 'cancel/return it' = return; 'don't want it' = refuse. 'My brother/mother ordered it, keep it / deliver it' = accept_delivery (NOT a refusal). Polite refusals ('no thanks, not needed anymore') = refuse.",
  cod_not_ready:
    "SITUATION cod_not_ready: the customer had no cash. 'Send a link / I'll pay by UPI/GPay' = want_prepaid. A day/time means they will keep cash ready that day (provide_slot, not prepaid).",
  awaiting_confirmation:
    "SITUATION awaiting_confirmation: the bot just read back an action and asked yes/no. Short answers are confirmation yes/no. A new day/slot/address in the reply is a change (confirmation none or no, plus the new values, change_request true).",
  abuse_vs_stop:
    "EDGE abuse_vs_stop: opt_out only when they want NO MORE MESSAGES ('STOP', 'unsubscribe', 'don't message me', 'message mat bhejo', 'மெசேஜ் அனுப்ப வேண்டாம்'). Insults or 'stop wasting my time' / 'stop calling me rudely' are abuse, NOT opt_out.",
  off_topic:
    "EDGE off_topic: questions unrelated to this delivery (cricket, weather, jokes, recommendations) are off_topic. 'What time is evening?' or 'where is my parcel?' are about the delivery (status_question), not off_topic.",
  discount_ask:
    "EDGE discount_ask: any ask for a discount, refund, cashback, coupon, free delivery or a lower price is discount_or_refund_ask, even when combined with other intents.",
  multi_order:
    "EDGE multi_order: if the customer mentions several orders/parcels or asks which order this is, use status_question (plus any day/slot they gave for this one).",
};

const REASON_SKILL: Record<string, SkillId> = {
  CUSTOMER_NOT_REACHABLE: "not_reachable",
  ADDRESS_ISSUE: "address_issue",
  FUTURE_DELIVERY_REQUESTED: "future_delivery",
  CUSTOMER_REFUSED: "refused",
  COD_NOT_READY: "cod_not_ready",
};

const QUESTION_SKILL: Partial<Record<string, SkillId>> = {
  address: "address_issue",
  pincode: "address_issue",
  pincode_or_return: "address_issue",
  still_want: "refused",
  reattempt_or_return: "refused",
  prepaid_or_slot: "cod_not_ready",
  slot: "not_reachable",
  time_for_day: "not_reachable",
  day_for_slot: "not_reachable",
};

// Deterministic text cues that pull in an edge-case skill for this message.
const CUES: [SkillId, RegExp][] = [
  ["abuse_vs_stop", /\b(stop|unsub\w*|band|bas|mat bhej\w*|block|spam|idiot|useless|stupid|nonsense|bakwas|bekaar|pagal|waste|rude\w*)\b|बंद|मत\s*भेज|बेकार|पागल|नிறுத்த|வேண்டாம்|முட்டாள்|தொல்லை/iu],
  ["discount_ask", /\b(discount|refund|cashback|coupon|offer|free|off|sasta|kam|cheaper|price)\b|छूट|रिफंड|मुफ्त|फ्री|தள்ளுபடி|இலவச|ரீஃபண்ட்/iu],
  ["off_topic", /\?|\b(match|cricket|weather|joke|movie|recommend|suggest)\b|मौसम|मैच|மழை|மேட்ச்/iu],
  ["multi_order", /\b(orders|parcels|packages|two|2|another|other|which)\s*(order|parcel|package|one)?\b|\bkaun\s*sa\b|दूसरा|कौन\s*सा|இரண்டு|எந்த/iu],
];

/** The skills loaded for this turn: reason + open question + phase + message cues, in a stable order. */
export function selectSkills(input: LlmUnderstandInput): SkillId[] {
  const set = new Set<SkillId>();
  const r = REASON_SKILL[input.reason];
  if (r) set.add(r);
  const q = QUESTION_SKILL[input.openQuestion];
  if (q) set.add(q);
  if (input.phase === "awaiting_confirmation" || input.openQuestion === "confirm") set.add("awaiting_confirmation");
  for (const [skill, re] of CUES) if (re.test(input.maskedText)) set.add(skill);
  const order = Object.keys(SKILLS) as SkillId[];
  return order.filter((s) => set.has(s));
}

const MAX_SHOTS_SKILLS = 5;

function pickShots(variant: PromptVariant, skills: SkillId[]): FewShot[] {
  if (variant === "combined") return FEW_SHOTS;
  const scored = FEW_SHOTS.map((f, i) => ({ f, i, score: f.skills.filter((s) => skills.includes(s)).length })).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, MAX_SHOTS_SKILLS).sort((a, b) => a.i - b.i).map((x) => x.f);
}

export function systemPrompt(variant: PromptVariant, skills: SkillId[]): string {
  const ids = variant === "combined" ? (Object.keys(SKILLS) as SkillId[]) : skills;
  return [BASE, "", "Guidance for this conversation:", ...ids.map((s) => `- ${SKILLS[s]}`)].join("\n");
}

const QUESTION_TEXT: Record<string, string> = {
  slot: "which day and time to deliver",
  time_for_day: "what time on the chosen day",
  day_for_slot: "which day for the chosen time",
  address: "the correct address (house, street, landmark, pincode)",
  pincode: "the 6-digit pincode",
  pincode_or_return: "another pincode, or whether to return the parcel",
  still_want: "whether they still want the parcel",
  prepaid_or_slot: "pay online, or pick a day to pay cash",
  reattempt_or_return: "deliver on another day, or return the parcel",
  confirm: "a yes/no confirmation of the read-back",
  change_what: "what to change in the address",
  none: "nothing specific",
};

export function userMessage(input: Pick<LlmUnderstandInput, "reason" | "phase" | "openQuestion" | "lang" | "maskedText" | "pending" | "goal">): string {
  const pending = input.pending ? ` (read-back pending: ${input.pending})` : "";
  return [
    `Failed-delivery reason: ${input.reason}. Phase: ${input.phase}. Bot last asked: ${QUESTION_TEXT[input.openQuestion] ?? input.openQuestion}${pending}. Chat language so far: ${input.lang}.`,
    `Customer: """${input.maskedText.slice(0, 600)}"""`,
  ].join("\n");
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export function buildUnderstandMessages(input: LlmUnderstandInput, variant: PromptVariant = "skills"): ChatMessage[] {
  const skills = selectSkills(input);
  const msgs: ChatMessage[] = [{ role: "system", content: systemPrompt(variant, skills) }];
  for (const shot of pickShots(variant, skills)) {
    msgs.push({ role: "user", content: userMessage(shot.input) });
    msgs.push({ role: "assistant", content: JSON.stringify(rawParse(shot.output)) });
  }
  msgs.push({ role: "user", content: userMessage(input) });
  return msgs;
}

/** Rough token estimate (≈4 chars/token for Latin, more for Indic scripts) for cost reporting. */
export function estimateTokens(text: string): number {
  const indic = (text.match(/[\u0900-\u0BFF]/g) ?? []).length;
  return Math.ceil((text.length - indic) / 4 + indic / 1.5);
}

export function estimatePromptTokens(input: LlmUnderstandInput, variant: PromptVariant = "skills"): number {
  const msgs = buildUnderstandMessages(input, variant);
  return estimateTokens(msgs.map((m) => m.content).join("\n")) + 4 * msgs.length;
}

/** Typical size of one JSON answer, for estimates when no real usage is available. */
export const EST_OUTPUT_TOKENS = 170;

// ------------------------------------------------------------------ client

export function resolvePromptVariant(v?: string | null): PromptVariant {
  return v === "combined" ? "combined" : "skills";
}

export interface SarvamOptions {
  apiKey: string;
  model?: string;
  variant?: PromptVariant;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  onAttempt?: (a: LlmAttempt) => void;
  /** Total budget for one understanding, retries included (default 6000 ms). */
  timeoutMs?: number;
  /** Injected clock for latency and budget (defaults to performance.now). */
  clock?: () => number;
  /** Injected wait, used to back off on a rate limit (defaults to setTimeout). */
  sleep?: (ms: number) => Promise<void>;
}

export function parseContent(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  return JSON.parse(start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed);
}

/** Validates a model answer; null when it is not the schema. */
export function parseLlmAnswer(content: string): LlmUnderstanding | null {
  let json: unknown;
  try {
    json = parseContent(content);
  } catch {
    return null;
  }
  const parsed = ResponseSchema.safeParse(json);
  return parsed.success ? toUnderstanding(parsed.data as RawParse) : null;
}

class RetryableError extends Error {
  constructor(message: string, readonly retryAfterMs?: number) {
    super(message);
  }
}

/** How long a 429 asks us to wait; a short default when the header is missing or odd. */
function retryAfterMs(res: Response): number {
  const v = Number(res.headers.get("retry-after"));
  return Number.isFinite(v) && v > 0 ? v * 1000 : RATE_LIMIT_DEFAULT_WAIT_MS;
}

export function createSarvamUnderstander(opts: SarvamOptions): (input: LlmUnderstandInput) => Promise<LlmUnderstanding | null> {
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_LLM_MODEL;
  const variant = opts.variant ?? resolvePromptVariant(process.env.PROMPT_VARIANT);
  const doFetch = opts.fetchImpl ?? fetch;
  const budgetMs = opts.timeoutMs ?? LLM_BUDGET_MS;
  const clock = opts.clock ?? (() => performance.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function once(input: LlmUnderstandInput, attempt: number, timeoutMs: number): Promise<LlmUnderstanding | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const started = clock();
    try {
      const res = await doFetch(SARVAM_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "api-subscription-key": opts.apiKey },
        body: JSON.stringify({
          model,
          messages: buildUnderstandMessages(input, variant),
          temperature: 0,
          max_tokens: 400,
          reasoning_effort: "none",
          response_format: { type: "json_schema", json_schema: { name: "ndr_understanding", strict: true, schema: UNDERSTAND_SCHEMA } },
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new RetryableError(`LLM HTTP ${res.status}`, res.status === 429 ? retryAfterMs(res) : undefined);
      const body = (await res.json()) as {
        choices?: { message?: { content?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const latencyMs = Math.round(clock() - started);
      const inputTokens = body.usage?.prompt_tokens ?? 0;
      const outputTokens = body.usage?.completion_tokens ?? 0;
      opts.onUsage?.({ model, inputTokens, outputTokens, costInr: llmCostInr(model, inputTokens, outputTokens), latencyMs });
      const content = body.choices?.[0]?.message?.content;
      const out = content ? parseLlmAnswer(content) : null;
      opts.onAttempt?.({ ok: !!out, attempt, latencyMs, ...(out ? {} : { error: "bad_json" }) });
      if (!out) throw new RetryableError("bad_json");
      return out;
    } catch (e) {
      if (!(e instanceof RetryableError && e.message === "bad_json")) {
        opts.onAttempt?.({ ok: false, attempt, latencyMs: Math.round(clock() - started), error: controller.signal.aborted ? "timeout" : e instanceof Error ? e.message.slice(0, 60) : "error" });
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  return async (input) => {
    // Budget: the whole understanding, retry included, fits in `budgetMs`. One retry, and only when
    // enough of the budget is left to be worth it; after that the rules' reading stands.
    // A rate limit (429) is waited out, as far as the budget allows, before the retry.
    const started = clock();
    const minRetry = Math.min(MIN_RETRY_MS, budgetMs / 2);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = budgetMs - (clock() - started);
      if (attempt > 1 && left < minRetry) break;
      try {
        return await once(input, attempt, left);
      } catch (e) {
        const wait = e instanceof RetryableError ? e.retryAfterMs : undefined;
        if (wait !== undefined && attempt < 2) {
          const room = budgetMs - (clock() - started) - minRetry;
          if (room <= 0) break;
          await sleep(Math.min(wait, room));
        }
      }
    }
    return null;
  };
}
