import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  row: null as null | Record<string, unknown>,
  optedOut: false,
  offered: false,
  queries: [] as { q: string; params: unknown[] }[],
};

vi.mock("@/lib/db", () => ({
  sql: async (text: string, params: unknown[] = []) => {
    const q = text.replace(/\s+/g, " ").trim();
    state.queries.push({ q, params });
    if (q.includes("WHERE c.channel_token = $1") || q.includes("WHERE c.id = $1")) return { rows: state.row ? [state.row] : [], rowCount: state.row ? 1 : 0 };
    if (q.startsWith("SELECT 1 FROM opt_outs")) return { rows: [], rowCount: state.optedOut ? 1 : 0 };
    if (q.startsWith("SELECT 1 FROM events")) return { rows: [], rowCount: state.offered ? 1 : 0 };
    return { rows: [], rowCount: 1 };
  },
  getPool: () => {
    throw new Error("not used");
  },
}));

import { liveKitEnv, voiceProfile } from "@/lib/voice/config";
import { isAgentRequest } from "@/lib/voice/auth";
import { createVoiceSession, roomBelongsTo, type DispatchMetadata, type LiveKitPort } from "@/lib/voice/session";
import { callUrl, escalateToVoice } from "@/lib/voice/escalate";

const ENV = { url: "wss://ndr.livekit.cloud", apiUrl: "https://ndr.livekit.cloud", apiKey: "k", apiSecret: "s", agentName: "ndr-voice" };

function fakePort() {
  const calls: { room: string; agent: string; metadata: DispatchMetadata }[] = [];
  const port: LiveKitPort = {
    async dispatch(room, agent, metadata) {
      calls.push({ room, agent, metadata: JSON.parse(metadata) as DispatchMetadata });
    },
    async token(identity, room) {
      return `jwt:${identity}:${room}`;
    },
    async deleteRoom() {},
  };
  return { port, calls };
}

beforeEach(() => {
  state.row = { id: "cv_abc", status: "active", language: "hi", brand: "Snitch", tms_key_id: "t1", awb: "AWB1", takeover_by: null, phone_hash: "ph", items: [{ name: "Tee" }], channel_token: "tok_tok_tok" };
  state.optedOut = false;
  state.offered = false;
  state.queries = [];
});

describe("voice config", () => {
  // "The guy that is speaking Hindi... just simply use that voice in English as well" (Kartik, 25 Dec):
  // English is spoken by the same Sarvam speaker as Hindi, in Indian English, so a language switch
  // mid-call keeps one voice.
  it("English speaks with the Hindi voice (Sarvam shubh, en-IN); Hindi and Tamil with Sarvam", () => {
    expect(voiceProfile("en", {}).tts).toEqual({ provider: "sarvam", model: "bulbul:v3", speaker: "shubh", languageCode: "en-IN", pace: 1.1 });
    expect(voiceProfile("hi", {}).tts).toEqual({ provider: "sarvam", model: "bulbul:v3", speaker: "shubh", languageCode: "hi-IN", pace: 1.1 });
    expect(voiceProfile("hinglish", {}).tts).toMatchObject({ provider: "sarvam", languageCode: "hi-IN" });
    expect(voiceProfile("ta", {}).tts).toEqual({ provider: "sarvam", model: "bulbul:v4-flash", speaker: "gokul_ta_narration", languageCode: "ta-IN", pace: 1.1 });
  });

  it("English can go back to Deepgram Aura-2 with TTS_PROVIDER_EN=deepgram", () => {
    expect(voiceProfile("en", { TTS_PROVIDER_EN: "deepgram" }).tts).toEqual({ provider: "deepgram", model: "aura-2-apollo-en", speed: 1.1 });
    expect(voiceProfile("en", { TTS_PROVIDER_EN: " Deepgram ", DEEPGRAM_TTS_VOICE_EN: "aura-2-odysseus-en", DEEPGRAM_TTS_SPEED_EN: "1.2" }).tts).toEqual({
      provider: "deepgram",
      model: "aura-2-odysseus-en",
      speed: 1.2,
    });
    // A Deepgram voice name alone no longer moves English off the Hindi speaker; anything else is Sarvam.
    expect(voiceProfile("en", { DEEPGRAM_TTS_VOICE_EN: "aura-2-odysseus-en" }).tts).toMatchObject({ provider: "sarvam", languageCode: "en-IN" });
    expect(voiceProfile("en", { TTS_PROVIDER_EN: "elevenlabs" }).tts).toMatchObject({ provider: "sarvam" });
    expect(voiceProfile("en", { SARVAM_TTS_SPEAKER_EN: "aditya", SARVAM_TTS_PACE_EN: "1.2" }).tts).toMatchObject({ speaker: "aditya", pace: 1.2, languageCode: "en-IN" });
  });

  // "Slow with gaps" (Kartik, 25 Dec): a slightly quicker default, tunable from Vercel without a redeploy
  // of the app logic (the worker reads it from the dispatch metadata).
  it("speaks a little faster than the provider default, and the owner can tune it per language", () => {
    expect(voiceProfile("en", { TTS_PROVIDER_EN: "deepgram", DEEPGRAM_TTS_SPEED_EN: "1.25" }).tts).toMatchObject({ speed: 1.25 });
    expect(voiceProfile("en", { SARVAM_TTS_PACE_EN: "1.25" }).tts).toMatchObject({ pace: 1.25 });
    expect(voiceProfile("hinglish", { SARVAM_TTS_PACE_HI: "1.2" }).tts).toMatchObject({ pace: 1.2 });
    expect(voiceProfile("ta", { SARVAM_TTS_PACE_TA: "0.95" }).tts).toMatchObject({ pace: 0.95 });
    // Out of the providers' accepted range (Deepgram 0.7-1.5, Sarvam 0.5-2.0): clamped, never rejected.
    expect(voiceProfile("en", { TTS_PROVIDER_EN: "deepgram", DEEPGRAM_TTS_SPEED_EN: "3" }).tts).toMatchObject({ speed: 1.5 });
    expect(voiceProfile("hi", { SARVAM_TTS_PACE_HI: "0.1" }).tts).toMatchObject({ pace: 0.5 });
    // Garbage falls back to the default.
    expect(voiceProfile("en", { TTS_PROVIDER_EN: "deepgram", DEEPGRAM_TTS_SPEED_EN: "fast" }).tts).toMatchObject({ speed: 1.1 });
    // A Deepgram voice set for Hindi gets a Deepgram speed.
    expect(voiceProfile("hi", { DEEPGRAM_TTS_VOICE_HI: "aura-2-future-hi" }).tts).toEqual({ provider: "deepgram", model: "aura-2-future-hi", speed: 1.1 });
  });

  it("env overrides voices and the STT model", () => {
    expect(voiceProfile("ta", { SARVAM_TTS_SPEAKER_TA: "vijay_ta_narration", SARVAM_TTS_MODEL_TA: "bulbul:v4-flash" }).tts).toMatchObject({ speaker: "vijay_ta_narration", model: "bulbul:v4-flash" });
    expect(voiceProfile("en", { DEEPGRAM_STT_MODEL: "nova-2" }).stt.model).toBe("nova-2");
  });

  it("transcribes in Nova-3 multi mode with language hints, so code-mixed speech works", () => {
    expect(voiceProfile("hinglish", {}).stt).toEqual({ provider: "deepgram", model: "nova-3", language: "multi", languageHint: ["hi", "en"], endpointingMs: 100 });
    expect(voiceProfile("ta", { DEEPGRAM_STT_LANGUAGE_TA: "ta" }).stt).toMatchObject({ language: "ta", languageHint: [], endpointingMs: 25 });
  });

  it("derives the server API URL from the WebSocket URL and needs all three LiveKit values", () => {
    expect(liveKitEnv({ LIVEKIT_URL: "wss://x.livekit.cloud", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" })).toMatchObject({ apiUrl: "https://x.livekit.cloud", agentName: "ndr-voice" });
    expect(liveKitEnv({ LIVEKIT_URL: "wss://x.livekit.cloud", LIVEKIT_API_KEY: "k" })).toBeNull();
  });
});

describe("worker auth", () => {
  const env = { VOICE_AGENT_SECRET: "a-long-shared-secret-123" };
  it("accepts only the exact bearer secret", () => {
    expect(isAgentRequest("Bearer a-long-shared-secret-123", env)).toBe(true);
    expect(isAgentRequest("bearer a-long-shared-secret-123", env)).toBe(true);
    expect(isAgentRequest("Bearer a-long-shared-secret-124", env)).toBe(false);
    expect(isAgentRequest("a-long-shared-secret-123", env)).toBe(false);
    expect(isAgentRequest(null, env)).toBe(false);
  });
  it("refuses a short or missing secret", () => {
    expect(isAgentRequest("Bearer short", { VOICE_AGENT_SECRET: "short" })).toBe(false);
    expect(isAgentRequest("Bearer x", {})).toBe(false);
  });
});

describe("createVoiceSession", () => {
  it("dispatches the agent with the conversation, language, callback and voice profiles, and returns a join token", async () => {
    const { port, calls } = fakePort();
    const s = await createVoiceSession("tok_tok_tok", { callbackUrl: "https://ndr.example" }, { env: ENV, port });
    expect(calls).toHaveLength(1);
    expect(calls[0].agent).toBe("ndr-voice");
    expect(roomBelongsTo(calls[0].room, "cv_abc")).toBe(true);
    expect(calls[0].metadata).toMatchObject({ conversationId: "cv_abc", language: "hi", callbackUrl: "https://ndr.example", customerIdentity: "customer-cv_abc" });
    expect(calls[0].metadata.voices.hi.tts.provider).toBe("sarvam");
    expect(calls[0].metadata.keyterms).toEqual(["Dellivery", "Snitch", "Tee"]);
    expect(s).toMatchObject({ url: ENV.url, room: calls[0].room, token: `jwt:customer-cv_abc:${calls[0].room}` });
    const ev = state.queries.find((x) => x.q.includes("'voice_call_started'"));
    expect(ev?.params.slice(0, 3)).toEqual(["t1", "AWB1", "cv_abc"]);
  });

  it("answers 503 when LiveKit isn't configured", async () => {
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: null })).rejects.toMatchObject({ status: 503, code: "voice_unconfigured" });
  });

  it("never calls an opted-out customer: by conversation status or by the permanent opt-out list", async () => {
    const { port, calls } = fakePort();
    state.row = { ...state.row, status: "opted_out" };
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ status: 403, code: "opted_out" });
    state.row = { ...state.row, status: "active" };
    state.optedOut = true;
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ status: 403, code: "opted_out" });
    expect(calls).toHaveLength(0);
  });

  it("doesn't call when a human holds the chat or nothing is left to do", async () => {
    const { port, calls } = fakePort();
    state.row = { ...state.row, takeover_by: "ritu" };
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ code: "with_team" });
    state.row = { ...state.row, takeover_by: null, status: "resolved" };
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ code: "nothing_to_do" });
    state.row = null;
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  it("reports a dispatch failure as voice_unavailable", async () => {
    const port: LiveKitPort = { dispatch: async () => Promise.reject(new Error("quota")), token: async () => "t", deleteRoom: async () => {} };
    await expect(createVoiceSession("tok_tok_tok", { callbackUrl: "x" }, { env: ENV, port })).rejects.toMatchObject({ status: 503, code: "voice_unavailable" });
  });

  it("room names are tied to their conversation", () => {
    expect(roomBelongsTo("ndr-cv_abc-1a2b3c4d", "cv_abc")).toBe(true);
    expect(roomBelongsTo("ndr-cv_other-1a2b", "cv_abc")).toBe(false);
    expect(roomBelongsTo("ndr-cv_abc-../x", "cv_abc")).toBe(false);
  });
});

describe("escalateToVoice", () => {
  const on = { NEXT_PUBLIC_VOICE_ENABLED: "true", LIVEKIT_URL: "wss://x", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s", PUBLIC_APP_URL: "https://ndr.example/" };

  it("does nothing while voice is switched off", async () => {
    expect(await escalateToVoice("cv_abc", { ...on, NEXT_PUBLIC_VOICE_ENABLED: "false" })).toEqual({ offered: false, reason: "voice_disabled" });
    expect(state.queries).toHaveLength(0);
  });

  it("posts the localised call link once and records the offer", async () => {
    const r = await escalateToVoice("cv_abc", on);
    expect(r).toEqual({ offered: true, url: "https://ndr.example/call/tok_tok_tok" });
    const msg = state.queries.find((x) => x.q.startsWith("INSERT INTO messages"));
    expect(String(msg?.params[1])).toContain("https://ndr.example/call/tok_tok_tok");
    expect(String(msg?.params[1])).toMatch(/[\u0900-\u097F]/); // Hindi conversation, Hindi offer
    expect(JSON.parse(String(msg?.params[3]))).toEqual({ voice_offer: true });
    const ev = state.queries.find((x) => x.q.includes("'voice_call_offered'"));
    expect(String(ev?.params[3])).not.toContain("tok_tok_tok"); // the token never lands on the timeline

    state.offered = true;
    expect(await escalateToVoice("cv_abc", on)).toEqual({ offered: false, reason: "already_offered" });
  });

  it("never offers a call to an opted-out or finished conversation", async () => {
    state.optedOut = true;
    expect(await escalateToVoice("cv_abc", on)).toEqual({ offered: false, reason: "not_callable" });
    state.optedOut = false;
    state.row = { ...state.row, status: "handed_off" };
    expect(await escalateToVoice("cv_abc", on)).toEqual({ offered: false, reason: "not_callable" });
  });

  it("builds the link from the public URL, the Vercel production host, or a relative path", () => {
    expect(callUrl("t0k", { PUBLIC_APP_URL: "https://a.example" })).toBe("https://a.example/call/t0k");
    expect(callUrl("t0k", { VERCEL_PROJECT_PRODUCTION_URL: "ndr.vercel.app" })).toBe("https://ndr.vercel.app/call/t0k");
    expect(callUrl("t0k", {})).toBe("/call/t0k");
  });
});

describe("caller microphone", () => {
  it("always asks the browser for echo cancellation, noise suppression and gain control", async () => {
    const { MIC_CONSTRAINTS } = await import("@/lib/voice/mic");
    expect(MIC_CONSTRAINTS).toMatchObject({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  });
});
