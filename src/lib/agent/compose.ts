// Model-written replies. The engine still decides WHAT to say (a vetted template carrying the facts:
// dates, slots, amounts, links, the read-back); the model only rewrites it so it sounds like a good
// human desk agent, in the customer's language and script, and acknowledges a complaint in their
// own terms. Code then checks the rewrite against the draft and falls back to the template when any
// check fails: same numbers, days, months, links and placeholders; nothing promised; the question
// (and the yes word of a read-back) still asked; the right script; not much longer than the draft.
// The model never sees PII: the customer's text is masked, and the draft's name and address are
// replaced by placeholders before the call and put back after it.

import type { Lang, Tone } from "@/lib/brands/config";
import { findForbiddenPromises } from "./guard";
import { hinglishMarkerCount } from "./nlu/lang";
import { countDevanagari, countTamil, normalizeDigits } from "./nlu/text";
import {
  llmCostInr,
  parseContent,
  SARVAM_URL,
  DEFAULT_LLM_MODEL,
  type LlmUsage,
} from "./llm";

export interface ComposeInput {
  lang: Lang;
  reason: string;
  tone: Tone;
  /** The customer's latest message, masked. */
  customerText: string;
  /** The template reply for this turn, with PII replaced by placeholders. */
  draft: string;
  complaint: boolean;
  /** An apology was already given earlier in this chat: acknowledge briefly, don't apologise again. */
  apologizedBefore?: boolean;
  hedge: boolean;
  /** "voice": the reply is spoken on a call (spoken-style prompt, tighter checks). Default chat. */
  channel?: "chat" | "voice";
}

export type Composer = (input: ComposeInput) => Promise<string | null>;

// ------------------------------------------------------------------ checks

const PLACEHOLDER = /<[A-Z]+_\d+>/g;
const URL = /https?:\/\/\S+/g;
const EN_DAYS =
  /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\b/gi;
const EN_MONTHS =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b/gi;
const HI_DAYS = /रविवार|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार/gu;
const HI_MONTHS =
  /जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर/gu;
const TA_DAYS = /ஞாயிறு|திங்கள்|செவ்வாய்|புதன்|வியாழன்|வெள்ளி|சனி/gu;
const TA_MONTHS =
  /ஜனவரி|பிப்ரவரி|மார்ச்|ஏப்ரல்|மே|ஜூன்|ஜூலை|ஆகஸ்ட்|செப்டம்பர்|அக்டோபர்|நவம்பர்|டிசம்பர்/gu;

const DAY_INDEX: Record<string, number> = {
  sun: 0,
  sunday: 0,
  रविवार: 0,
  ஞாயிறு: 0,
  mon: 1,
  monday: 1,
  सोमवार: 1,
  திங்கள்: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  मंगलवार: 2,
  செவ்வாய்: 2,
  wed: 3,
  wednesday: 3,
  बुधवार: 3,
  புதன்: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  गुरुवार: 4,
  வியாழன்: 4,
  fri: 5,
  friday: 5,
  शुक्रवार: 5,
  வெள்ளி: 5,
  sat: 6,
  saturday: 6,
  शनिवार: 6,
  சனி: 6,
};

/** Commitments a template never makes; allowed only when the draft itself has the word. */
const EXTRA_PROMISES: RegExp[] = [
  /\b(guarantee\w*|promise\w*|ensure\w*|make sure|definitely|surely|for sure|100\s*%|without fail|never happen again|won'?t happen again|will (call|phone|ring) you|call you before)\b/i,
  /\b(pakka|zaroor|zarur|pakki|dobara nahi hoga|phir nahi hoga|call kar(ega|enge|egi)|phone kar(ega|enge|egi)|call karke aayega)\b/i,
  /ज़रूर|जरूर|पक्का|गारंटी|वादा|दोबारा\s*नहीं\s*होगा|फ़ोन\s*कर(ेगा|ेंगे)|फोन\s*कर(ेगा|ेंगे)|कॉल\s*कर(ेगा|ेंगे)/u,
  /நிச்சயம்|உறுதியாக|கண்டிப்பாக|மீண்டும்\s*நடக்காது|அழைப்பார்/u,
];

const YES_WORDS = ["Yes", "Haan", "हाँ", "ஆம்"];

function numbers(s: string): Set<string> {
  return new Set(
    (normalizeDigits(s).match(/\d+/g) ?? []).map((n) => String(Number(n))),
  );
}

function matches(s: string, re: RegExp): string[] {
  return (s.match(new RegExp(re.source, re.flags)) ?? []).map((x) =>
    x.toLowerCase(),
  );
}

function weekdays(s: string): Set<number> {
  const out = new Set<number>();
  for (const re of [EN_DAYS, HI_DAYS, TA_DAYS])
    for (const m of matches(s, re)) if (m in DAY_INDEX) out.add(DAY_INDEX[m]);
  return out;
}

function months(s: string): Set<string> {
  return new Set([
    ...matches(s, EN_MONTHS).map((m) => m.slice(0, 3)),
    ...matches(s, HI_MONTHS),
    ...matches(s, TA_MONTHS),
  ]);
}

function subset<T>(a: Set<T>, b: Set<T>): boolean {
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function letters(s: string): number {
  return (s.match(/\p{L}/gu) ?? []).length || 1;
}

/** Why a model rewrite can't be sent (null = it can). On a call (`voice`) it must also be speech:
 *  one short paragraph, no emoji, no list, not much longer than the template. */
export function checkComposed(
  draft: string,
  out: string,
  lang: Lang,
  opts: { voice?: boolean } = {},
): string | null {
  const o = out.trim();
  if (!o) return "empty";
  if (opts.voice) {
    if (/\p{Extended_Pictographic}/u.test(o)) return "emoji";
    if (/\n/.test(o)) return "format";
    if (o.length > draft.length * 1.25 + 60) return "too_long";
  }
  if (o.length > draft.length * 1.6 + 200) return "too_long";
  const ph = (s: string) => new Set(s.match(PLACEHOLDER) ?? []);
  if (!subset(ph(draft), ph(o)) || !subset(ph(o), ph(draft)))
    return "placeholders";
  const urls = (s: string) =>
    new Set(s.match(URL)?.map((u) => u.replace(/[).,!?]+$/, "")) ?? []);
  if (!subset(urls(draft), urls(o)) || !subset(urls(o), urls(draft)))
    return "links";
  const nd = numbers(draft.replace(URL, " ").replace(PLACEHOLDER, " "));
  const no = numbers(o.replace(URL, " ").replace(PLACEHOLDER, " "));
  if (!subset(nd, no)) return "numbers_missing";
  if (!subset(no, nd)) return "numbers_added";
  if (
    !subset(weekdays(draft), weekdays(o)) ||
    !subset(weekdays(o), weekdays(draft))
  )
    return "weekday";
  if (!subset(months(o), months(draft)) || !subset(months(draft), months(o)))
    return "month";
  if (findForbiddenPromises(o).length) return "promise";
  for (const re of EXTRA_PROMISES)
    if (re.test(o) && !re.test(draft)) return "promise";
  if (draft.includes("?") && !o.includes("?")) return "question_dropped";
  const yes = YES_WORDS.filter((w) => draft.includes(w));
  if (yes.length && !yes.some((w) => o.toLowerCase().includes(w.toLowerCase())))
    return "yes_word_dropped";
  // Script: Hindi in Devanagari, Tamil in Tamil script, English and Hinglish in Roman letters.
  const dev = countDevanagari(o) / letters(o);
  const tam = countTamil(o) / letters(o);
  if (
    lang === "hi" &&
    dev < Math.min(0.6, (countDevanagari(draft) / letters(draft)) * 0.8)
  )
    return "script";
  if (
    lang === "ta" &&
    tam < Math.min(0.6, (countTamil(draft) / letters(draft)) * 0.8)
  )
    return "script";
  if (
    (lang === "en" || lang === "hinglish") &&
    countDevanagari(o) + countTamil(o) >
      countDevanagari(draft) + countTamil(draft)
  )
    return "script";
  if (
    lang === "hinglish" &&
    hinglishMarkerCount(draft).markers >= 2 &&
    hinglishMarkerCount(o).markers < 2
  )
    return "language";
  if (
    lang === "en" &&
    hinglishMarkerCount(o).markers > hinglishMarkerCount(draft).markers + 1
  )
    return "language";
  return null;
}

// ------------------------------------------------------------------ masking of the draft

/** Replaces known PII in the draft with placeholders; returns the masked text and the way back. */
export function maskDraft(
  draft: string,
  known: {
    names?: (string | null | undefined)[];
    address?: (string | null | undefined)[];
  },
): { masked: string; map: Record<string, string> } {
  const map: Record<string, string> = {};
  let masked = draft;
  const put = (kind: string, values: (string | null | undefined)[]) => {
    let n = 0;
    // Longest first, so "Flat 302, Sai Residency" goes before "Sai Residency".
    for (const v of [
      ...new Set(
        values.filter((x): x is string => !!x && x.trim().length >= 2),
      ),
    ].sort((a, b) => b.length - a.length)) {
      if (!masked.includes(v)) continue;
      const ph = `<${kind}_${++n}>`;
      map[ph] = v;
      masked = masked.split(v).join(ph);
    }
  };
  put("ADDR", known.address ?? []);
  put("NAME", known.names ?? []);
  return { masked, map };
}

export function unmaskDraft(text: string, map: Record<string, string>): string {
  return text.replace(PLACEHOLDER, (ph) => map[ph] ?? ph);
}

// ------------------------------------------------------------------ prompt

const LANG_RULE: Record<Lang, string> = {
  en: "English.",
  hinglish:
    "Hinglish: Hindi written in Roman letters, the casual way Indians text (e.g. 'Koi baat nahi, kal shaam bhej dete hain'). Never Devanagari.",
  hi: "Hindi in Devanagari script. Brand, product and English words like 'online', 'link', 'AWB' may stay in Roman letters.",
  ta: "Tamil in Tamil script. Brand, product and words like 'online', 'link', 'AWB' may stay in Roman letters.",
};

// ------------------------------------------------------------------ calls

/** The model's budget on a call: past this the template is spoken (a caller can't wait in silence). */
export const VOICE_COMPOSE_TIMEOUT_MS = 2500;

/**
 * Decisions that mean the caller said something off-script this turn: a complaint, a side question
 * (why are you calling, which order, can I pick it up, are you a bot, a discount), or a hedge. Only
 * then does a call wait for the model; a plain answer ("tomorrow", "evening", "yes") is spoken from
 * the template at once. Add a decision here when the engine learns a new kind of side answer.
 */
const VOICE_COMPOSE_DECISIONS = new Set([
  "complaint_acknowledged",
  "why_contact_answered",
  "order_info_given",
  "hub_pickup_not_offered",
  "disclosed_automation",
  "no_promise",
  "hedge_wait",
  "excuse_acknowledged",
  "status_answered",
]);
const VOICE_COMPOSE_INTENTS = new Set(["complaint", "hedge", "status_question", "order_question", "off_topic"]);

export function voiceWantsCompose(decisions: readonly { type: string; detail?: Record<string, unknown> }[]): boolean {
  return decisions.some(
    (d) =>
      VOICE_COMPOSE_DECISIONS.has(d.type) ||
      (d.type === "understood" && Array.isArray(d.detail?.intents) && (d.detail.intents as unknown[]).some((i) => VOICE_COMPOSE_INTENTS.has(String(i)))),
  );
}

function voiceSystemPrompt(lang: Lang): string {
  return [
    "You are the voice of Dellivery, an Indian courier, on a phone call about a cash-on-delivery parcel that could not be delivered. You sound like a warm, quick, sharp human support agent talking, never like an IVR or a chat message.",
    "You get what the caller just said and a DRAFT reply that already holds the right content. Rewrite the DRAFT as what you would SAY next, so it answers what the caller actually said.",
    `Language: ${LANG_RULE[lang]}`,
    "Hard rules:",
    "1. Keep every fact exactly: every number, date, weekday, month, time range, amount (₹) and placeholder like <NAME_1>, written as in the draft (they are turned into speech later). Add no new fact, number, date, time, name or link.",
    "2. Never promise or offer a refund, discount, cashback, compensation or a guarantee, and never say the delivery person will call or that it won't happen again. Don't blame the caller or the delivery person.",
    "3. First acknowledge what the caller said in a few natural words (an explanation like 'I was in a meeting' gets an easy 'no problem', not an apology; a complaint gets one short sincere sorry; never apologise twice in a call).",
    "4. Spoken style: 1-3 short sentences, plain words, no emoji, no brackets, no lists, no colons, no line breaks, no 'Hi'/'Hello', no sign-off. Fewer commas: every comma is a pause.",
    "5. If the draft asks something, end with the draft's question (same choice, same yes/no words if shown). One question only.",
    'Return only JSON: {"reply": "..."}.',
  ].join("\n");
}

export function composeSystemPrompt(lang: Lang, channel: "chat" | "voice" = "chat"): string {
  if (channel === "voice") return voiceSystemPrompt(lang);
  return [
    "You write WhatsApp replies for Dellivery, an Indian courier, after a cash-on-delivery parcel could not be delivered. You sound like a kind, sharp human support agent: warm, calm, specific, never robotic.",
    "You get the customer's latest message and a DRAFT reply that already holds the right content. Rewrite the DRAFT so it reads naturally and fits what the customer just said.",
    `Language: ${LANG_RULE[lang]}`,
    "Hard rules:",
    "1. Keep every fact exactly: every number, date, weekday, month, time range, amount (₹), link and placeholder like <NAME_1> or <ADDR_1>, written as in the draft. Add no new fact, number, date, time, name or link.",
    "2. Never promise or offer a refund, discount, cashback, free delivery, compensation or a guarantee, and never say the delivery person will call, that it won't happen again, or anything you can't be sure of. Don't blame the customer or the delivery person.",
    "3. If the customer complained or sounds upset, open with ONE short sincere line that acknowledges what they actually said (for example: they had the cash ready but no call came), and say sorry. No apology when they didn't complain, and never the same apology twice in a chat.",
    "4. Keep the draft's purpose and order: what was done or offered, then its question. If the draft asks something, end with that same question; if it asks for a yes/no confirmation, keep the yes/no words shown in it (e.g. 'Haan / Nahi').",
    "5. WhatsApp style: short sentences, at most about 4 of them unless the draft lists options, at most one emoji, no 'Hi'/'Hello' mid-conversation, no sign-off.",
    'Return only JSON: {"reply": "..."}.',
  ].join("\n");
}

export function composeUserMessage(input: ComposeInput): string {
  const flags = [
    input.complaint ? (input.apologizedBefore ? "the customer is still unhappy; you already apologised earlier, so acknowledge it in a few words without apologising again" : "the customer is complaining") : "",
    input.hedge ? "the customer has not decided yet" : "",
  ]
    .filter(Boolean)
    .join("; ");
  return [
    `Failed-delivery reason: ${input.reason}. Brand tone: ${input.tone}.${flags ? ` Note: ${flags}.` : ""}`,
    `${input.channel === "voice" ? "Caller just said" : "Customer just wrote"}: """${input.customerText.slice(0, 600)}"""`,
    `DRAFT: """${input.draft}"""`,
  ].join("\n");
}

const COMPOSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply"],
  properties: { reply: { type: "string" } },
} as const;

export interface ComposerOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  /** One attempt, no retry: on any failure the template goes out (default 4500 ms). */
  timeoutMs?: number;
}

export function createSarvamComposer(opts: ComposerOptions): Composer {
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_LLM_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 4500;
  return async (input) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = performance.now();
    try {
      // One quick retry on a rate limit, inside the same time budget; after that the template goes out.
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await doFetch(SARVAM_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "api-subscription-key": opts.apiKey,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: composeSystemPrompt(input.lang, input.channel) },
              { role: "user", content: composeUserMessage(input) },
            ],
            temperature: 0.2,
            max_tokens: input.channel === "voice" ? 250 : 500,
            reasoning_effort: "none",
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "ndr_reply",
                strict: true,
                schema: COMPOSE_SCHEMA,
              },
            },
          }),
          signal: controller.signal,
        });
        if (
          res.status === 429 &&
          attempt === 1 &&
          performance.now() - started < timeoutMs - 2000
        ) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        if (!res.ok) return null;
        const body = (await res.json()) as {
          choices?: { message?: { content?: string | null } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const inputTokens = body.usage?.prompt_tokens ?? 0;
        const outputTokens = body.usage?.completion_tokens ?? 0;
        opts.onUsage?.({
          model,
          inputTokens,
          outputTokens,
          costInr: llmCostInr(model, inputTokens, outputTokens),
          latencyMs: Math.round(performance.now() - started),
        });
        const content = body.choices?.[0]?.message?.content;
        if (!content) return null;
        const json = parseContent(content) as { reply?: unknown };
        return typeof json.reply === "string" ? json.reply.trim() : null;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}
