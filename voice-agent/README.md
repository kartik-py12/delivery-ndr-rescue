# NDR voice agent (LiveKit worker)

The "incoming call" bonus: when a customer doesn't reply on chat, the chat offers a call. The call
rings in the browser (`/call/<token>`), with no phone network involved. This worker handles the
audio: speech-to-text, turn-taking, barge-in (the caller can interrupt) and text-to-speech. It has
**no LLM**. Every final transcript goes to the Vercel app's `/api/voice/turn`, which runs the
same state machine, guards and idempotent TMS write-back as the chat.

```
browser ──WebRTC──▶ LiveKit Cloud ◀── this worker (agent "ndr-voice")
   │                                     │  Deepgram STT (Nova-3) · Silero VAD · turn detector
   │ POST /api/voice/session             │  Sarvam Bulbul TTS (one speaker for English/Hindi/Hinglish, a Tamil voice)
   ▼                                     ▼
Vercel app ◀──── /api/voice/start · /api/voice/turn · /api/voice/end (Bearer VOICE_AGENT_SECRET)
```

Call flow:
1. The ringing screen opens and calls `POST /api/voice/session`. The app creates room
   `ndr-<conversationId>-<rand>` and dispatches this agent with metadata (conversation, language,
   voices, callback URL), so the free-plan cold start (10–20 s) happens while the phone rings.
2. The agent joins and waits up to 60 s for `customer-<conversationId>`.
3. On pick-up it calls `/api/voice/start` and speaks the opening in about 40 words: who is
   calling, the parcel, why, the AI and transcript notice, and one question.
4. Each user turn goes to `/api/voice/turn`, which runs the same engine as the chat and answers
   with one utterance already in spoken form (`toSpeakable`: "tomorrow, Saturday", "399 rupees",
   no AWB unless asked). A turn slower than 1.8 s gets a short filler ("Okay, one second."). A
   failed call is retried once with the **same turn id**, and the app replays the first result
   rather than running the words twice.
5. When the conversation is finished the agent says the last line (which ends with goodbye), then
   keeps the line open about 5 s (longer while the caller is still talking). Every line can be
   interrupted, the last one too, and whatever the caller says over it or in that window goes to
   `/api/voice/turn` like any turn: "please speak in Hindi", "repeat that" or "what time?" get the
   booking again in the right language, "thanks" gets a goodbye, and nothing is written to the TMS
   twice. At most three such turns; then the agent deletes the room (the caller's screen shows
   "call ended") and posts `/api/voice/end`. A call that ends any other way (opt-out, closed,
   handed off, API down) hangs up right after its last line. Silence: one "Are you still there?",
   then goodbye. Hard cap: 8 minutes.
6. Barge-in: an interruption needs 0.8 s of speech and two words, and a transcript that starts over
   the agent's own voice and is a blip or mostly the agent's words is dropped as echo. End of turn:
   LiveKit's turn detector with a 0.45 s floor and a 3 s ceiling.

## Deploy (owner, from your own terminal)

You need the LiveKit CLI (`lk`), a LiveKit Cloud project on the new account, a Deepgram key and a
Sarvam key (for Hindi, Hinglish and Tamil voices; see "Voices" below).

```bash
cd voice-agent

# 1. Link the CLI to the new LiveKit Cloud account (opens a browser).
lk cloud auth

# 2. Put the agent's secrets in .env.secrets (git-ignored, and excluded from the build upload).
#    Do NOT include LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET: LiveKit Cloud injects them
#    and refuses them as secrets.
cat > .env.secrets <<'EOF'
DEEPGRAM_API_KEY=...
SARVAM_API_KEY=...
NDR_API_BASE=https://<your-production-domain>
VOICE_AGENT_SECRET=<openssl rand -hex 32>
EOF

# 3. Register the agent, build and deploy the first version. Pick the region nearest India
#    when asked. This writes livekit.toml (agent id + project). Commit that file: it has no secrets.
lk agent create --secrets-file .env.secrets

# 4. Check it.
lk agent status
lk agent logs            # see `lk agent logs --help` for build vs. runtime logs

# Later changes:
lk agent deploy                                                   # new version
lk agent update-secrets --secrets "VOICE_AGENT_SECRET=..."        # one secret (rolling restart)
lk agent update-secrets --secrets-file .env.secrets --overwrite   # replace all secrets
```

Rollback is a paid-plan feature. On the free plan, revert the code and run `lk agent deploy`.
`livekit.toml` is written by `lk agent create`. This repo ships the one for Kartik's deployed
`ndr-voice` agent (project subdomain and agent id: identifiers, not secrets); delete it before
`lk agent create` if you deploy to your own LiveKit project. The Dockerfile follows LiveKit's pip template and runs
`python agent.py start`.

## Vercel environment variables

| Variable | Value |
|---|---|
| `LIVEKIT_URL` | `wss://<project>.livekit.cloud` (LiveKit Cloud dashboard → Settings → Keys) |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | an API key pair of the **same** project |
| `VOICE_AGENT_SECRET` | the same value as the agent secret |
| `NEXT_PUBLIC_VOICE_ENABLED` | `true` (turns on the call offer and the call page) |

Optional: `LIVEKIT_AGENT_NAME` (default `ndr-voice`, must match the worker's),
`PUBLIC_APP_URL` (absolute call links in chat; otherwise the Vercel production host is used),
`VOICE_CALLBACK_BASE_URL` (what the worker calls; defaults to the request origin; the worker's
`NDR_API_BASE` wins anyway), and the voice overrides below. Redeploy after changing them.

If Vercel Deployment Protection is on for previews, point `NDR_API_BASE` at production. The
worker can't get past the protection page.

## Voices (checked 2026-12-24)

| Language | Speech-to-text | Text-to-speech |
|---|---|---|
| English | Deepgram `nova-3`, `multi` (hint en, hi) | Sarvam `bulbul:v3`, speaker `shubh`, `en-IN` (the Hindi voice) |
| Hindi | Deepgram `nova-3`, `multi` (hint hi, en) | Sarvam `bulbul:v3`, speaker `shubh`, `hi-IN` |
| Hinglish | Deepgram `nova-3`, `multi` (hint hi, en) | Sarvam `bulbul:v3`, speaker `shubh`, `hi-IN` |
| Tamil | Deepgram `nova-3`, `multi` (hint ta, en) | Sarvam `bulbul:v4-flash`, speaker `gokul_ta_narration`, `ta-IN` |

- Deepgram Aura-2 has **no Hindi or Tamil voices** (English, Spanish, German, French, Dutch,
  Italian and Japanese only): https://developers.deepgram.com/docs/tts-models. So those languages
  use Sarvam through LiveKit's Sarvam plugin.
- I found no "Ajay" voice in Deepgram's, Sarvam's (v3 or v4-flash) or Cartesia's Hindi catalogues. `shubh` is Sarvam's
  default male voice. "Gokul" exists: livekit-plugins-sarvam 1.9.7 accepts `gokul_ta_narration` on
  `bulbul:v4-flash` and rejects plain `gokul` on `bulbul:v3`, although Sarvam's page lists it there.
- English uses the same Sarvam speaker as Hindi, in Indian English, so a call that switches
  language keeps one voice (Kartik's ask, 25 Dec). **Every call's speech now draws on Sarvam
  credit.** `TTS_PROVIDER_EN=deepgram` in Vercel brings back Aura-2 (`DEEPGRAM_TTS_VOICE_EN`,
  default `aura-2-apollo-en`). Without `SARVAM_API_KEY` on the worker, English falls back to Aura-2.
- Change any voice from Vercel without redeploying the worker: `SARVAM_TTS_SPEAKER_EN`,
  `SARVAM_TTS_MODEL_EN`, `SARVAM_TTS_SPEAKER_HI`, `SARVAM_TTS_MODEL_HI`, `SARVAM_TTS_SPEAKER_TA`, `SARVAM_TTS_MODEL_TA`.
  Setting `DEEPGRAM_TTS_VOICE_HI` / `_TA` switches that language to a Deepgram voice, for the day
  Deepgram ships one. `DEEPGRAM_STT_MODEL` and `DEEPGRAM_STT_LANGUAGE_<EN|HI|HINGLISH|TA>`
  override speech-to-text.
- Speaking rate, also from Vercel: `SARVAM_TTS_PACE_EN` / `SARVAM_TTS_PACE_HI` /
  `SARVAM_TTS_PACE_TA` (Sarvam `pace`, 0.5-2.0) and `DEEPGRAM_TTS_SPEED_EN` (Aura-2 `speed`,
  0.7-1.5, only with `TTS_PROVIDER_EN=deepgram`). Default 1.1 each, a little
  quicker than the providers' normal rate; out-of-range values are clamped. A worker built before
  this setting existed ignores it: redeploy the worker once (`lk agent deploy` from `voice-agent/`).
- If the worker has no `SARVAM_API_KEY`, Hindi and Tamil calls apologise in English and end.
  They don't read Devanagari with an English voice.

## Free plan behaviour

LiveKit Cloud Build plan: 1,000 agent-session minutes a month, up to 5 concurrent sessions, and
"Build-plan agents might shut down after all active sessions end… up to 10 to 20 seconds of delay
before the agent joins" (https://docs.livekit.io/deploy/admin/quotas-and-limits.md). The agent
doesn't sleep on an idle timer that a ping could reset. It shuts down when no session is active, so
the only way to keep it awake is to keep a session open, and that burns the minutes. The app hides
the wake-up behind the ringing screen and says honestly that it may take 10–20 s.

## Local development

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest                      # unit + SDK wiring tests; no network, no keys
cp .env.example .env.local  # fill in; NDR_API_BASE=http://localhost:3000 works locally
python agent.py dev
```

Use a different `LIVEKIT_AGENT_NAME` (for example `ndr-voice-dev`) for both the local worker and the
local Next.js app. Otherwise dispatches can land on the deployed worker.
