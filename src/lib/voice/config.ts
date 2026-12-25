// Voice-call configuration: which speech models serve each conversation language, and how the
// app reaches LiveKit. Vercel is the single source of truth: the session route puts the per-language
// profiles into the agent's dispatch metadata, so the owner retunes voices with a Vercel env change
// and no worker redeploy.
//
// Model facts (checked 2026-12-24, re-check before relying on them):
// - Deepgram Nova-3 transcribes en, hi and ta, and its "multi" mode code-switches between them
//   (https://developers.deepgram.com/docs/models-languages-overview). Deepgram recommends
//   endpointing=100 for code-switching (https://developers.deepgram.com/docs/multilingual-code-switching).
// - Deepgram Aura-2 speaks English (several accents, no en-IN), Spanish, German, French, Dutch,
//   Italian and Japanese only: there is no Hindi or Tamil voice (https://developers.deepgram.com/docs/tts-models).
//   Hindi, Hinglish and Tamil therefore use Sarvam Bulbul, which LiveKit ships a plugin for
//   (https://docs.livekit.io/agents/models/tts/sarvam.md). Sarvam has no "Ajay".
// - English is spoken by the same Sarvam speaker as Hindi ("shubh" on bulbul:v3 with en-IN, which
//   livekit-plugins-sarvam 1.9.7 lists among its languages and speakers): Kartik liked that voice and
//   asked for it in English too (25 Dec), and a mid-call language switch then keeps one voice.
//   TTS_PROVIDER_EN=deepgram brings back Aura-2. Every call's speech now draws on Sarvam credit. "Gokul" is a Tamil
//   voice: livekit-plugins-sarvam 1.9.7 accepts it as "gokul_ta_narration" on bulbul:v4-flash and
//   rejects plain "gokul" on bulbul:v3, although Sarvam's own page lists it there
//   (https://docs.sarvam.ai/api/getting-started/models/bulbul.md).

import type { Lang } from "@/lib/brands/config";

export const LANGS: readonly Lang[] = ["en", "hi", "hinglish", "ta"] as const;

export interface SttProfile {
  provider: "deepgram";
  model: string;
  /** Deepgram language code, or "multi" for code-switching. */
  language: string;
  /** Biases "multi" detection without restricting it (Nova-3 only). */
  languageHint: string[];
  endpointingMs: number;
}

export type TtsProfile =
  /** speed: Aura-2 speaking rate, 0.7-1.5 (1.0 = Deepgram's normal rate). */
  | { provider: "deepgram"; model: string; speed: number }
  /** pace: Sarvam speech rate multiplier, 0.5-2.0 here (bulbul:v4-flash's range; v3 takes 0.3-3.0). */
  | { provider: "sarvam"; model: string; speaker: string; languageCode: string; pace: number };

export interface VoiceProfile {
  lang: Lang;
  stt: SttProfile;
  tts: TtsProfile;
}

type Env = Record<string, string | undefined>;

const STT_HINTS: Record<Lang, string[]> = {
  en: ["en", "hi"],
  hinglish: ["hi", "en"],
  hi: ["hi", "en"],
  ta: ["ta", "en"],
};

const SARVAM_LANGUAGE_CODE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", hinglish: "hi-IN", ta: "ta-IN" };

function pick(env: Env, key: string, fallback: string): string {
  const v = env[key]?.trim();
  return v ? v : fallback;
}

// Speaking rate. Kartik found the English voice "slow with gaps" on the 25 Dec test call: a touch
// above the providers' normal rate sounds like a quick human agent without rushing. Ranges from the
// installed plugins (livekit-plugins-deepgram 1.9.7 MIN/MAX_SPEED; livekit-plugins-sarvam 1.9.7 pace
// bounds); out-of-range values are clamped so a typo in Vercel can't break a call.
const DEFAULT_RATE = 1.1;
const DEEPGRAM_SPEED: [number, number] = [0.7, 1.5];
const SARVAM_PACE: [number, number] = [0.5, 2.0];

function rate(env: Env, key: string, [lo, hi]: [number, number]): number {
  const raw = env[key]?.trim();
  const v = raw ? Number(raw) : NaN;
  if (!Number.isFinite(v)) return DEFAULT_RATE;
  return Math.min(hi, Math.max(lo, Math.round(v * 100) / 100));
}

function ttsFor(lang: Lang, env: Env): TtsProfile {
  const suffix = lang === "en" ? "EN" : lang === "ta" ? "TA" : "HI";
  const speed = rate(env, `DEEPGRAM_TTS_SPEED_${suffix}`, DEEPGRAM_SPEED);
  if (lang === "en") {
    // The Hindi speaker in Indian English by default; Aura-2 only when the owner asks for it.
    if (env.TTS_PROVIDER_EN?.trim().toLowerCase() === "deepgram") {
      return { provider: "deepgram", model: pick(env, "DEEPGRAM_TTS_VOICE_EN", "aura-2-apollo-en"), speed };
    }
  } else {
    // A Deepgram voice wins if the owner sets one (for the day Deepgram ships Hindi or Tamil).
    const deepgram = env[`DEEPGRAM_TTS_VOICE_${suffix}`]?.trim();
    if (deepgram) return { provider: "deepgram", model: deepgram, speed };
  }
  const defaults = lang === "ta" ? { model: "bulbul:v4-flash", speaker: "gokul_ta_narration" } : { model: "bulbul:v3", speaker: "shubh" };
  return {
    provider: "sarvam",
    model: pick(env, `SARVAM_TTS_MODEL_${suffix}`, defaults.model),
    speaker: pick(env, `SARVAM_TTS_SPEAKER_${suffix}`, defaults.speaker),
    languageCode: SARVAM_LANGUAGE_CODE[lang],
    pace: rate(env, `SARVAM_TTS_PACE_${suffix}`, SARVAM_PACE),
  };
}

/** The speech stack for one conversation language. */
export function voiceProfile(lang: Lang, env: Env = process.env): VoiceProfile {
  const upper = lang.toUpperCase();
  const language = pick(env, `DEEPGRAM_STT_LANGUAGE_${upper}`, "multi");
  return {
    lang,
    stt: {
      provider: "deepgram",
      model: pick(env, "DEEPGRAM_STT_MODEL", "nova-3"),
      language,
      languageHint: language === "multi" ? STT_HINTS[lang] : [],
      endpointingMs: language === "multi" ? 100 : 25,
    },
    tts: ttsFor(lang, env),
  };
}

/** All four profiles, so the worker can switch voice when the customer switches language mid-call. */
export function voiceProfiles(env: Env = process.env): Record<Lang, VoiceProfile> {
  return Object.fromEntries(LANGS.map((l) => [l, voiceProfile(l, env)])) as Record<Lang, VoiceProfile>;
}

export function normalizeLang(value: string | null | undefined): Lang {
  return (LANGS as readonly string[]).includes(value ?? "") ? (value as Lang) : "en";
}

export interface LiveKitEnv {
  /** wss:// URL the browser joins. */
  url: string;
  /** https:// URL for server APIs (dispatch, rooms). */
  apiUrl: string;
  apiKey: string;
  apiSecret: string;
  agentName: string;
}

/** null when the voice feature isn't configured; routes answer 503 then. */
export function liveKitEnv(env: Env = process.env): LiveKitEnv | null {
  const url = env.LIVEKIT_URL?.trim();
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  return {
    url,
    apiUrl: url.replace(/^ws(s?):\/\//, "http$1://"),
    apiKey,
    apiSecret,
    agentName: pick(env, "LIVEKIT_AGENT_NAME", "ndr-voice"),
  };
}

/** Shared secret the LiveKit worker presents to /api/voice/{start,turn,end}. */
export function agentSecret(env: Env = process.env): string | null {
  const s = env.VOICE_AGENT_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

/** How long the agent waits for the customer to pick up before leaving the room. */
export const RING_TIMEOUT_SEC = 60;
/** Hard cap per call: a stuck call must not burn the plan's agent minutes. */
export const MAX_CALL_SEC = 8 * 60;
/** Final conversation statuses: nothing left to do on a call. */
export const FINAL_STATUSES = new Set(["resolved", "opted_out", "closed", "handed_off"]);
