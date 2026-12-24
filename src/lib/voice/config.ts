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
//   (https://docs.livekit.io/agents/models/tts/sarvam.md). Sarvam has no "Ajay". "Gokul" is a Tamil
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
  | { provider: "deepgram"; model: string }
  | { provider: "sarvam"; model: string; speaker: string; languageCode: string };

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

const SARVAM_LANGUAGE_CODE: Record<Exclude<Lang, "en">, string> = { hi: "hi-IN", hinglish: "hi-IN", ta: "ta-IN" };

function pick(env: Env, key: string, fallback: string): string {
  const v = env[key]?.trim();
  return v ? v : fallback;
}

function ttsFor(lang: Lang, env: Env): TtsProfile {
  if (lang === "en") return { provider: "deepgram", model: pick(env, "DEEPGRAM_TTS_VOICE_EN", "aura-2-apollo-en") };
  const suffix = lang === "ta" ? "TA" : "HI";
  // A Deepgram voice wins if the owner sets one (for the day Deepgram ships Hindi or Tamil).
  const deepgram = env[`DEEPGRAM_TTS_VOICE_${suffix}`]?.trim();
  if (deepgram) return { provider: "deepgram", model: deepgram };
  const defaults = lang === "ta" ? { model: "bulbul:v4-flash", speaker: "gokul_ta_narration" } : { model: "bulbul:v3", speaker: "shubh" };
  return {
    provider: "sarvam",
    model: pick(env, `SARVAM_TTS_MODEL_${suffix}`, defaults.model),
    speaker: pick(env, `SARVAM_TTS_SPEAKER_${suffix}`, defaults.speaker),
    languageCode: SARVAM_LANGUAGE_CODE[lang],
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
