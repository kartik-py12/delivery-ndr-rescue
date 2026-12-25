# Architecture

One Next.js 16 app (App Router, TypeScript) on Vercel, one Postgres database (Neon), and an optional LiveKit voice worker. Every way in (grader hooks, customer chat, voice turns, ops console, cron tick) goes through one conversation service, so what the graders test is what a customer gets.

Code map: `src/lib/tms` (TMS client, ledger, limiter, poller), `src/lib/agent` (engine, rules NLU, LLM interpreter, arbitration, templates, composer, guard, calendar), `src/lib/conversation/service.ts` (glue: locks, persistence, timeline), `src/lib/voice` (call sessions, the turn API, spoken wording), `src/lib/pii` (masking), `src/lib/ops` (console queries and metrics), `src/lib/eval` (eval runner, grader, persona simulator), `src/app` (routes and pages), `voice-agent/` (Python LiveKit worker, no LLM), `db/migrations` (schema).

## System

```mermaid
flowchart LR
  subgraph Customers
    CC["Customer chat<br/>/c/{token}, judge view /demo/{token}"]
    VB["Browser call<br/>/call/{token}"]
  end
  G["Grader hooks<br/>/api/eval/conversations"]
  VW["Voice worker (LiveKit)<br/>Deepgram Nova-3 STT, Sarvam Bulbul TTS<br/>VAD, turn detector, echo guard; no LLM"]
  subgraph Vercel["Next.js on Vercel"]
    R["Route handlers<br/>/api/chat, /api/eval, /api/voice/*,<br/>/api/webhooks/tms, /api/cron/tick, /api/ops/*"]
    S["Conversation service<br/>advisory lock per conversation,<br/>timeline, persistence"]
    E["Agent engine<br/>state machine, rules NLU,<br/>arbitration, templates, promise guard"]
    M["PII masker"]
    T["TMS client<br/>rate limiter, retries, idempotency,<br/>write ledger, read-back verify"]
    O["Ops console<br/>/ops, /ops/metrics, /ops/rules, /ops/evals"]
  end
  L["LLM (Sarvam)<br/>masked text in, strict JSON out"]
  TMS["Dellivery TMS sandbox<br/>30 req/min, flaky"]
  DB[("Postgres (Neon)")]
  CRON["Scheduled GitHub Action (5 min)<br/>+ open ops console<br/>call /api/cron/nudge"]

  CC --> R
  G --> R
  VB -. WebRTC .-> VW
  VW -->|"Bearer VOICE_AGENT_SECRET"| R
  R --> S --> E
  E --> M --> L
  E -->|"pincode check, write"| T
  T --> TMS
  S --> DB
  T -->|"ledger, limiter"| DB
  CRON --> R
  TMS -. "ndr.created (receiver built, not registered)" .-> R
  O --> DB
  O -->|"takeover, send, release"| S
```

The cron tick does four jobs: sends the one reminder, hands silent conversations to the desk after it, finishes TMS writes that a request left unconfirmed, and polls the open-NDR feed (the source of truth, since the TMS webhook drops events). Vercel Hobby cron only runs daily, so `.github/workflows/tick.yml` calls the secret-free `/api/cron/nudge` every five minutes and an open ops console nudges it too. The nudge runs the tick at most once a minute across all instances (one atomic upsert claims the slot) and returns only counts; `/api/cron/tick` with `CRON_SECRET` stays for a manual run.

## One customer turn

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer or grader
  participant API as Route handler
  participant SVC as Conversation service
  participant PG as Postgres
  participant ENG as Agent engine
  participant LLM as LLM (masked)
  participant TMS as TMS client and sandbox

  C->>API: POST /api/eval/conversations/{id}/messages {text}
  API->>SVC: handleInbound(id, text, writeDeadline 45 s)
  SVC->>PG: BEGIN, pg_advisory_xact_lock("conv:{id}"), lock_timeout 55 s
  SVC->>PG: load conversation and shipment, insert inbound message
  SVC->>SVC: timeline message_in (masked preview)
  alt a desk agent has taken over
    SVC-->>C: {messages: []} (bot_paused event)
  end
  SVC->>ENG: handleCustomerMessage(context, state, text, ports)
  ENG->>ENG: rules NLU on raw text, per-message language
  alt rules read STOP
    ENG->>PG: opt_outs insert (hashed phone)
    ENG->>TMS: POST /opt-out (idempotent)
  else brand blocked phrase
    ENG->>ENG: hand off to desk, no model call
  else normal turn
    ENG->>ENG: maskPii(text): names, phones, addresses, pincodes become placeholders
    ENG->>LLM: masked text + dialogue position (6.5 s cap)
    LLM-->>ENG: strict JSON (intents, day, slot, address placeholders, flags)
    ENG->>ENG: arbitrate rules vs LLM, unmask locally, IST date rules (window, no Sunday, no past slot)
    opt address piece with a pincode
      ENG->>TMS: GET /v1/pincodes/{p}
    end
    alt change is complete but not confirmed
      ENG->>ENG: read back day/slot or full address, wait for yes
    else customer said yes to a pending read-back
      ENG->>TMS: write(awb, action)
      TMS->>PG: ledger lookup and claim (one live re-attempt per shipment)
      TMS->>TMS: POST with Idempotency-Key ndr-sha256(tenant|awb|action|payload)
      alt 5xx, dropped connection or timeout
        TMS->>TMS: GET /v1/shipments/{awb}. Already applied means succeeded, never resent
        TMS->>TMS: Not applied means backoff with jitter, resend with the SAME key
      end
      TMS->>PG: ledger succeeded / failed / unknown
    end
  end
  ENG-->>SVC: replies (templates, tone, promise guard), new state, decisions
  SVC->>PG: insert bot messages, update conversation, flush timeline events
  SVC->>PG: COMMIT (releases the lock)
  SVC-->>C: {messages: [{text}]} after any write-back
```

Rules that hold on every turn:

- **The model reads; code decides.** It sees masked text and returns meaning. Code owns dates, pincode digits, calendar rules and every write.
- **Replies: Conversational or Guided** (`src/lib/agent/compose.ts`, per-brand `replyStyle`). Code picks the turn's vetted templates first. In Conversational mode (the default) the model then rewords them to fit what the customer said, seeing masked text only. `checkComposed` rejects the rewording if any number, weekday, month, link or placeholder changes, if the question or the read-back's yes word is dropped, if the language or script changes, if the promise guard finds anything or if it runs too long; the template is sent instead and the timeline shows "Reply kept as template". Guided sends the templates as written and costs about ₹0.03 less per chat.
- **A hedge never writes.** "Let me think", "sochta hu", "baad mein bataunga", a bare "hmm" in any script: either reader flagging a hedge blocks the yes, and `execute()` refuses any write in a turn with a hedge (`write_blocked_hedge`). The bot says nothing changes until the customer says yes, and keeps the read-back open.
- **Complaints get an apology first, once.** If either reader flags a complaint ("your delivery boy never called"), the turn opens with an apology before the options, and a complaint's "nahi" is not read as a no. Later complaints in the same chat are acknowledged without a second apology.
- **Questions we can't act on get an honest answer.** "Can I pick it up from the hub?" is answered as not offered, with what we can do instead; it is not a request for a person and does not hand the chat off.
- **Address corrections apply to what was given.** "Flat 17 not 7" or "41 hai, 14 nahi" replaces that piece of the address already given and reads it back again.
- **Side questions are answered from the shipment.** "Which order was it? How much?" gets the product, brand, AWB tail and amount from the NDR, then the open question again.
- **Confirm before write, and the yes must be fresh.** A write happens only when a read-back is pending and the customer says yes to it. `execute()` checks this itself, whatever path got there: the agent's previous message must be the read-back of exactly this action (`readBackLive`), and the yes must carry no hesitation ("wait", "hold on", "I was talking to someone", "ruko", "ek minute"). Otherwise it reads the change back again and writes nothing (`write_blocked_needs_readback`). An LLM "yes" with nothing pending is ignored and recorded, and so is a one- or two-word reply that only the model reads as yes. A message that names another choice ("haan, online kar deta hu" while a slot waits) starts a new read-back instead of confirming the old one.
- **"As soon as possible" is a choice.** ASAP, "earliest", "nearest day", "kitni jaldi", "jitna jaldi", "how soon can you come?" pick the earliest open slot (on the named day if it has one) and read it back.
- **An excuse is not a complaint.** "I was in a meeting, couldn't pick up" gets "no problem, that happens" and the next question, not an apology. The "deliver another day, or return it?" question goes only to a bare "no" at the day question, never to an excuse, a complaint or someone who never refused.
- **Abuse has levels.** Severe abuse (slurs, threats, sexual content, strong profanity), or an insult that says "leave me alone", closes politely with no write. A mild insult at the bot ("are you dumb?", "pagal hai kya?") is acknowledged once, without an apology, and the turn's real request is handled; the third abusive turn closes.
- **Language switches only on a clear signal.** An explicit request ("please speak in Hindi", "Hindi mein bolo", "English please", "தமிழ்ல பேசுங்க") switches and repeats the open question; so does a real sentence in another language. "Yes. Go ahead." or "ok" never switches.
- **No question twice in the same words.** A repeated day question becomes the earliest-slot offer; a repeated read-back and a second "why are you calling?" get other words.
- **One write per conversation.** After a write, a change request goes to the desk instead of a second write.
- **Arbitration** (`src/lib/agent/arbitrate.ts`): a rules STOP ends the turn before any model call; "stop wasting my time" stays abuse, never opt-out; the model's opt-out counts only at confidence 0.7 or more; rules win on a single explicit day without a correction, the model wins on corrections ("not tomorrow, day after") and on time-of-day meaning ("after 6" is evening); address fields the model returns are dropped if they hold a word the customer never wrote; script decides the language (Devanagari, Tamil). Any model failure leaves the rules' reading in place (`llm_fallback_rules` on the timeline).
- **IST calendar** (`src/lib/agent/time.ts`): today to today+3 (a brand can shorten it), no Sundays, and today's slot stops being offered 90 minutes before it ends (`SLOT_LEAD_MIN`; morning ends 12:00, afternoon 16:00, evening 20:00 IST, so this evening is off the menu from 18:30). With one slot left on the chosen day it is read back directly instead of asked. A bad request gets the nearest valid day or slot, read back for a yes.

## Chat and voice share one engine

There is one brain. The grader hooks, the web chat, the judge view and the voice worker all call `handleInbound` in `src/lib/conversation/service.ts`, which runs `handleCustomerMessage` in `src/lib/agent/engine.ts` under the conversation's lock. Only the channel tag differs (`eval`, `chat` or `voice`): it changes wording and budgets, never rules or writes.

| Layer | File | What it does | What it may not do |
|---|---|---|---|
| Rules reading | `src/lib/agent/nlu/*` | Regex and keyword reading of the raw text: STOP, abuse level (severe, dismissive, mild), days and slots in four languages and Roman Tamil, ordinal dates as speech-to-text writes them ("twenty sixth"), ASAP ("as soon as possible", "kitni jaldi", "सबसे जल्दी"), hedges, excuses, address pieces, language and explicit language requests | — |
| Model reading | `src/lib/agent/llm.ts` | The same message, masked (`src/lib/pii/mask.ts`), to the LLM; strict JSON back (intents, day, slot, address placeholders, flags, confidence); 6 s budget | See names, phones, addresses or pincodes; decide anything |
| Arbitration | `src/lib/agent/arbitrate.ts` | Merges the two readings: a rules STOP wins before any model call, the rules win on a single explicit day, the model on corrections and time-of-day meaning; address words the customer never wrote are dropped; a language switch passes the same gate as the rules | Let the model alone opt someone out below 0.7 confidence, or confirm a write |
| State machine | `engine.ts` (`AgentState`: phase, goal, open question, draft, pending action, `readBackLive`, `writeDone`) | Picks the flow per NDR reason (re-attempt, address, prepaid, return), asks for what is missing one piece at a time, applies the IST calendar, proposes a pending action and reads it back | Write without a pending action |
| Replies | `src/lib/agent/templates.ts`, `compose.ts`, `guard.ts` | Vetted templates in en, hinglish, hi and ta. In Conversational mode the model may reword them (masked); `checkComposed` rejects a rewording that changes a number, weekday, month, link or placeholder, drops the question or the read-back's yes word, changes script, runs long or fails the promise guard, and then the template goes out | Send model text that failed a check |
| The write | `execute()` in `engine.ts` | The only write path. It refuses on a hedge, refuses unless the agent's **previous message was the read-back of exactly this action** and the yes carries no hesitation word ("wait", "hold on", "talking to someone", "ruko", "ek minute", "रुको", "இருங்க"), and refuses a second write after one succeeded (the change goes to the desk) | Write twice, or on a stale or muddled yes |
| TMS client | `src/lib/tms/*` | Idempotency key, ledger claim, rate limit, retries, read-back verification (below) | Double-book a re-attempt |

What the voice channel changes, and only on calls: shorter templates and one question at a time, a call opening of about 40 words, the model rewording only off-script turns (complaint, side question, hedge) within 2.5 s, a 15 s TMS write budget instead of 45 s, and every reply passed through `toSpeakable` before it is spoken (next section).

## Voice pipeline

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser /call/{token}
  participant LK as LiveKit Cloud
  participant W as Voice worker (voice-agent/)
  participant API as /api/voice/turn
  participant SVC as handleInbound (same engine)
  participant TTS as Sarvam Bulbul TTS

  B->>API: POST /api/voice/session (room + agent dispatch with per-language voice profiles)
  B-->>LK: WebRTC, mic with echo cancellation, noise suppression, gain control
  LK-->>W: caller audio
  W->>W: Silero VAD, LiveKit turn detector (end of turn after 0.45 to 3 s)
  W->>W: Deepgram Nova-3 "multi" (en/hi/ta code-switching) -> final transcript
  W->>W: echo guard: a transcript that started over the agent's voice and is a blip or mostly the agent's words is dropped
  W->>API: {conversation_id, text, turn_id}, Bearer VOICE_AGENT_SECRET
  Note over W: no answer in 1.8 s: a short filler ("Okay, one second.")
  API->>SVC: handleInbound(id, text, channel "voice", write budget 15 s)
  SVC-->>API: replies, after any TMS write
  API->>API: toSpeakable per reply (spoken phrasebook, "tomorrow, Saturday", "399 rupees", no AWB unless asked), then one utterance
  API-->>W: {replies: [one utterance], language, ended}
  W->>TTS: one say(), interruptible (barge-in needs 0.8 s and two words)
  TTS-->>B: speech
  Note over W: call finished: keep listening 5 s after the last line (longer while the caller talks, up to 3 more turns), then hang up
```

- **No LLM in the worker.** It is audio plumbing: speech-to-text, turn-taking, barge-in, echo guard, text-to-speech. Every decision is the engine's, so a spoken "yes" and a typed "yes" are the same event on the timeline.
- **Speech-to-text.** Deepgram Nova-3 in `multi` mode with a language hint per call (en+hi, hi+en, ta+en), endpointing 100 ms, keyterms "Dellivery", the brand and the item. Overrides from Vercel: `DEEPGRAM_STT_MODEL`, `DEEPGRAM_STT_LANGUAGE_*`.
- **Text-to-speech.** Sarvam `bulbul:v3` speaker `shubh` for English (`en-IN`), Hindi and Hinglish (`hi-IN`), so a caller who switches language keeps the same voice; Sarvam `bulbul:v4-flash` `gokul_ta_narration` for Tamil. Pace 1.1 by default. `TTS_PROVIDER_EN=deepgram` brings back Deepgram Aura-2 for English, and the worker falls back to Aura-2 for English if it cannot build the Sarvam voice. Deepgram has no Hindi or Tamil voice, so those calls end politely in English if Sarvam is unavailable. Profiles come from `src/lib/voice/config.ts` in the dispatch metadata, so a voice change is a Vercel env change, not a worker deploy.
- **Spoken wording.** `src/lib/voice/phrasebook.ts` maps the chat templates a call hears most to how a phone agent says them (no "Reply Yes to confirm"); `speakable.ts` turns dates into "tomorrow, Saturday" or a weekday (never "25 December", which a voice reads as "two five"), "₹399" into "399 rupees", pincodes and phone numbers into digits said one by one, drops emoji, brackets and the AWB, and keeps Devanagari and Tamil as they are. A reply no entry matches is still spoken in its chat wording, so the phrasebook can only improve a line, never drop one; `tests/voice.spoken.test.ts` renders the real templates through it.
- **One utterance per turn.** `joinSpoken` sends a turn's replies as one string; two `say()` calls left an audible gap.
- **Barge-in and echo.** Every line, the last one too, can be interrupted; an interruption needs 0.8 s of speech and two words, and if the caller goes quiet the agent resumes (false-interruption timeout 1.5 s). On laptop speakers the mic hears the agent, so `is_echo` in `voice-agent/ndr_voice/controller.py` drops a transcript that began over the agent's audio and is either one or two words or at least 60% words the agent said in the last 12 s.
- **Listening window.** When the conversation is finished, the call stays open about 5 s after the goodbye line (3.5 s more after the caller stops, at most 10 s extra) and answers up to three more turns: "please speak in Hindi", "repeat that" or "what time?" get the booking again, "thanks" gets a goodbye, nothing is written twice. An opt-out, close or hand-off hangs up right after its last line.
- **Retries.** A failed `/api/voice/turn` is retried once with the same `turn_id`; the app finds the `voice_turn` event for it and replays the first run's replies instead of running the words twice.
- **Limits.** Ring timeout 60 s, one "Are you still there?" after 12 s of silence, then goodbye; 8-minute hard cap per call.

## Data model

All tables are in `db/migrations/001_init.sql`, `002_tms.sql` and `003_rules.sql`; `004_perf_indexes.sql` adds indexes for the console's reads. Voice calls have no table of their own: each call's start, turns (ids and timings, never text) and end are rows in `events` (`voice_call_started`, `voice_turn`, ...), and spoken messages are rows in `messages` with `meta.channel = 'voice'`.

| Table | One line | Key columns |
|---|---|---|
| `tms_keys` | TMS API keys we have seen (graders send one per conversation), encrypted with AES-256-GCM | `id` = sha256(key) first 24 hex, `key_enc`, `source` (eval, live, demo), `label` |
| `shipments` | The NDR and shipment as read from the TMS; the only place customer name, phone and address live, apart from message text | PK (`tms_key_id`, `awb`), unique (`tms_key_id`, `ndr_id`), `reason_code`, `phone_hash`, `address` JSONB, `raw` |
| `conversations` | One per (tenant, NDR); the engine's state machine as JSON, outcome and timestamps | `id`, unique (`tms_key_id`, `ndr_id`), `status`, `outcome`, `state` JSONB, `language`, `channel_token`, `takeover_by`, `reminder_due_at`, `reminder_sent_at`, `resolved_at` |
| `messages` | Every message in and out | `conversation_id`, `direction`, `author` (customer, bot, ops, system), `text`, `meta` (channel, turn time) |
| `events` | The per-shipment timeline: NDR received, messages (masked previews), decisions, TMS calls with status, key and attempt, writes, verifications, takeovers | (`tms_key_id`, `awb`, `id`), `conversation_id`, `type`, `payload` JSONB |
| `tms_writes` | Write ledger, one row per idempotency key | PK `idempotency_key`, `awb`, `action`, `payload`, `status` (pending, unknown, succeeded, failed), `attempts`, `last_http_status`, `response`; partial unique index: one non-failed `reattempt` per (tenant, awb) |
| `tms_rate_limit` | Shared rate-limit state per key, so every serverless instance respects one budget | PK `tms_key_id`, `recent` BIGINT[] (grant times in the last 60 s), `blocked_until` |
| `opt_outs` | Permanent STOP list by salted phone hash, checked before any new conversation | PK `phone_hash`, `awb`, `tms_key_id` |
| `llm_usage` | Tokens, ₹ cost and latency per model call, for cost per rescue | `conversation_id`, `model`, `input_tokens`, `output_tokens`, `cost_inr`, `latency_ms` |
| `brand_configs` | Live per-brand config the agent reads (G2) | PK `brand`, `config` JSONB |
| `brand_config_versions` | Every saved brand config, immutable, with who and why; restore makes a new version | unique (`brand`, `version`), `changed_by`, `change_note` |
| `poll_state` | Last NDR poll per tenant and its result | PK `tms_key_id`, `last_polled_at`, `last_result` |
| `schema_migrations` | Applied migration files | PK `name` |

## TMS client design

`src/lib/tms/client.ts`, built against the real sandbox's behaviour (see `docs/tms-findings.md`).

- **Rate limiting.** The TMS allows 30 requests per minute per key in a fixed window whose alignment we cannot see. Two misaligned fixed windows can let twice the limit through, so our limiter keeps a sliding 60-second log of grant times and allows at most 25 in any 60 seconds (`TMS_RATE_LIMIT_PER_MIN`), leaving room for graders who read with the same key. The log lives in Postgres (`tms_rate_limit.recent`), locked with `SELECT ... FOR UPDATE` for the few milliseconds of a check, so concurrent serverless instances share one budget. A 429 from the TMS blocks the key until `Retry-After` for every instance.
- **Retries.** Up to 8 attempts per call, 8 s timeout per attempt, an overall deadline (25 s for reads, 40 s for writes, 45 s inside the grader hook). 5xx, timeouts and network errors back off exponentially with full jitter (uniform in 0 to min(4 s, 300 ms x 2^n)). A 429 waits for `Retry-After` and resends. Other 4xx errors are permanent and surface the TMS's error code (`SUNDAY`, `BAD_DATE`, `NOT_SERVICEABLE`, ...), which the engine turns into a new question.
- **Pagination.** The feed is walked by following `next_page` until null, never assuming a page size (the TMS caps pages at 50); a `next_page` that points back to a page already read stops the walk. The poller dedupes by `ndr_id` within a poll, because items closing mid-walk shift pages, and stops cleanly at its page or time limit.
- **Idempotency key.** `"ndr-" + sha256(tenant | awb | kind | canonical payload)`, first 40 hex characters. The sandbox's `Idempotency-Key` is global per tenant: the same key on another AWB or path replays the old response. So the key must encode the AWB and the action, and a random or per-action key would be wrong in both directions. The canonical payload sorts keys at every level and drops free-text fields (the re-attempt `note`, the RTO `reason`), so a reworded note is the same business action and collapses onto the same key.
- **One live re-attempt per shipment.** The sandbox books a second re-attempt when it gets a second key (two `REATTEMPT_SCHEDULED` events: the courier penalty in the brief). The ledger claims a row before any POST; a partial unique index on `tms_writes (tms_key_id, awb) WHERE action = 'reattempt' AND status <> 'failed'` makes a second, different re-attempt impossible across instances while the first is pending, unknown or succeeded. After a succeeded RTO or opt-out, the ledger refuses further writes for the shipment, except an opt-out, which is a consent record and always goes through. A permanently refused write (4xx) frees the slot for a corrected one. Within one process, writes to one AWB are also serialized by an in-memory lock.
- **Lost responses.** A 5xx, dropped connection or timeout on a write means it may have landed. The row is marked `unknown` and the client reads the shipment back: if the change is visible (`next_attempt` matches, address matches, payment mode is prepaid, status is `RTO_CONFIRMED`, `opted_out` is true), the write is marked succeeded and is never sent again. Otherwise it is resent with the same key, which the TMS dedupes. If the deadline runs out, the row stays `unknown` and the cron tick re-runs it through the same path: read first, then resend with the same key.
- **Privacy.** The API key goes only in the `Authorization` header and is never logged or put in events; pincode paths are masked in events.

## Trade-offs and what we deliberately did not build

| Decision | Why |
|---|---|
| WhatsApp-style web chat, not the WhatsApp Business API | The API needs Meta business verification and template approval per brand, which takes longer than the pilot. The channel is behind one service call, so a WhatsApp adapter plugs in later. |
| Replies from vetted templates; the model may only reword them, under checks | Brands bill Dellivery for promises. Templates in four languages plus a promise guard make "never promises a refund" a property of the code, not of a prompt. The model's rewording (Conversational mode) must keep every number, date, link and question and pass the guard, or the template goes out. Cost: about ₹0.03 more per chat, and a little less variety than free text. |
| Voice reuses the chat engine instead of a voice LLM | One set of rules, guards and tests for both channels; a spoken yes and a typed yes are the same event. Cost: the brain was built for typed chat, and the founder's first calls exposed gaps in spoken input (why are you calling, ASAP, excuses, mild insults), now fixed in the shared engine, and a voice layer (phrasebook, spoken dates) had to be added. |
| One Indian voice (Sarvam `shubh`) for English, Hindi and Hinglish | A caller who switches language keeps the same person on the line, and the founder preferred it to the US-accented English voice. Cost: every call's speech uses Sarvam credit. |
| LLM-first reading, rules as guardrails | The rules are 100% on the sample set but confidently wrong on unfamiliar phrasing ("mornings are bad, after 1"), which only a model fixes. Every turn waits for one model call (0.5 to 3 s, about ₹0.03); if the model is down, the rules carry on. |
| One write per conversation; later changes go to the desk | A second write is where double bookings come from. Customers rarely change twice; the desk handles it. |
| An address fix does not also book a re-attempt | Matches the gold outcomes in the sample data. Whether the TMS reschedules after an address update is a week-1 question for Dellivery (discovery note, section 7). |
| Rate limiter and ledger in Postgres, not Redis | One less service to run and pay for; a row lock per check is cheap at 25 requests a minute. |
| Our budget is 25 per minute, not 30 | Graders read the TMS with the same key; we leave them headroom so their checks do not hit 429s caused by us. |
| Stricter calendar than the TMS | The TMS accepts today's morning slot at 9 PM. We do not offer slots that have already ended, because the courier cannot deliver in the past. |
| Polling as the source of truth, one page per tick, only NDRs under 30 minutes old | The webhook drops events. Starting conversations only for fresh NDRs keeps the 30-minute SLA meaningful and avoids messaging thousands of stale seed events at once. |
| Browser call instead of a phone call for the voice bonus | No telephony number, KYC or per-minute cost; LiveKit's free plan covers a pilot. Cost: a 10 to 20 s cold start, hidden behind the ringing screen. |
| TMS keys stored encrypted | The grader hook passes a key on the first call only; later messages need it again. AES-256-GCM with `APP_SECRET`, never logged. |
| Brands can only tighten rules | A brand can shorten the window, drop slots or actions, or override wording, but an override that drops the read-back details or fails the promise guard is rejected. STOP, masking and the calendar cannot be switched off. |
| No inbound message-id dedupe | The web chat and the grader hook send no message id. A repeated message is processed again, serially, and cannot write twice: the conversation is already done, the ledger has the key. |
| Not built: refunds, discounts, order changes, proving who ordered | Out of scope by the brief; refunds and discounts are never offered by design. "My brother ordered it" gets one gentle check, then the refusal is respected. |

## Failure modes

| Failure | What happens |
|---|---|
| TMS returns 5xx or times out on a read | Retried with backoff and jitter inside the call's deadline. Starting a conversation fails with 502 if the TMS stays down; a pincode check that fails does not block the read-back (the TMS validates the pincode on write anyway). |
| TMS down during a write | Ambiguous attempts are verified by reading the shipment, then resent with the same key. Past the deadline the customer is told the change is noted, the conversation goes to the desk with reason `tms_unavailable`, and the cron tick finishes the write with the same key. |
| TMS loses the response to a write that succeeded | Read-back shows the change is there: recorded as succeeded, never resent. Tested with 20% lost responses across 200 shipments: one re-attempt each. |
| TMS rate limit (429) | `Retry-After` blocks the key for every instance through Postgres; the write is resent with the same key. A request with no slot left before its deadline is not sent at all. |
| LLM down, slow, rate-limited or returns bad JSON | Budget of 6 s with at most one retry (a 429 is waited out within the budget); the engine caps the call at 6.5 s. Then the rules' reading stands and the timeline records `llm_fallback_rules`. The customer sees no difference. |
| Duplicate inbound message | Processed again under the conversation lock; after the write, a repeated "yes" gets a short acknowledgement and no second write. |
| Concurrent messages to one conversation | Serialized by a Postgres advisory lock per conversation. Tested: two simultaneous "yes" messages produce one TMS write. |
| Two instances write the same AWB | Same idempotency key, ledger claim, partial unique index for re-attempts. Tested across two client instances. |
| STOP mid-flow | The rules' STOP wins before any model call, whatever is pending. The pending change is dropped, the phone hash goes on the permanent list, the TMS opt-out is called (even after a confirmed return), the same phone's other open conversations close too, each with its own TMS opt-out, and the bot never replies again, including to later NDRs for that phone. |
| Reminder timer | `reminder_due_at` is set whenever the bot waits on the customer (brand default 30 min). The tick sends exactly one reminder, then after a second wait (default 60 min) hands to the desk with outcome `no_reply`. A customer who replies after that is picked up again. Requires the tick to be scheduled. |
| Human takeover | While `takeover_by` is set, inbound messages are stored and the bot stays silent; the tick skips the conversation. Hand-back returns control. Only the agent who took over can send. |
| Neon pooler and advisory locks | Neon's pooled URL runs PgBouncer in transaction mode, where a session advisory lock can be taken on one server connection and "released" on another, leaving it held forever. Before the fix this left chat turns waiting on a lock nobody held. Fix: all locks are transaction-scoped (`pg_advisory_xact_lock`, released at COMMIT or ROLLBACK) on a dedicated client, over `DATABASE_URL_UNPOOLED` when set, with a `lock_timeout` so a stuck lock fails the request instead of hanging it. Migrations use the same pattern with a new lock key, a 15 s lock timeout and a 20 s cap at boot. |
| Voice worker cold start (free plan) | The agent can take 10 to 20 s to join; the ringing screen covers it and says so. The worker waits up to 60 s for the caller. |
| `/api/voice/turn` fails or is slow | A filler after 1.8 s; one retry with the same `turn_id` (the app replays the first run instead of running it twice); if the API stays down, the call says the team will follow up on chat and ends. The chat conversation is unchanged. |
| Echo on laptop speakers | Transcripts that began over the agent's voice and are a blip or mostly its own words are dropped; barge-in needs 0.8 s and two words. |
| Caller speaks over or after the last line | Heard: every line is interruptible and the call listens about 5 s after its goodbye (up to three more turns), without a second write. |
| Sarvam voice unavailable | English falls back to Deepgram Aura-2 when the worker cannot build the Sarvam voice; Hindi, Hinglish and Tamil calls apologise in English and end (an English voice must not read Devanagari). A Sarvam account that runs out of credit mid-pilot is not detected ahead of time. |
| Instance dies mid-write | The ledger row stays `pending`. The next attempt for that change, or the tick after a minute, reads the shipment first and does not resend a write that landed. |

## Safety rules (locked)

These hold for every brand and both channels. A brand's DIY rules can tighten them, never switch them off (`src/lib/ops/rules.ts` rejects such a config).

1. **Disclose automation.** Every call greeting says it is Dellivery's automated assistant and that the call is transcribed (`openingLine` in `src/lib/voice/lines.ts`); on chat and on calls, "are you a bot?" is always answered honestly and a person is offered (`T.botAnswer`; arbitration ORs the question from either reader). The chat opening itself says "This is Dellivery" and does not say it is automated until asked.
2. **No promises.** No refund, discount, cashback, free delivery, compensation, guarantee or "won't happen again", in any language (`src/lib/agent/guard.ts` on every reply, model rewordings included; brand overrides validated).
3. **No blame.** Neither the courier nor the customer is blamed; a complaint gets one apology and the fix.
4. **Read back, then a fresh yes, then one write.** No TMS write without a read-back in the previous agent message and a clear yes with no hedge or hesitation; exactly one write per conversation; a later change goes to the desk.
5. **Never double-book.** Deterministic idempotency key per (tenant, AWB, action, payload), a ledger claim before the POST, one live re-attempt per shipment, read-back before any resend.
6. **STOP wins.** Read by rules before any model call; permanent hashed-phone opt-out, TMS opt-out, no message ever again, the same phone's other open conversations closed too.
7. **No PII to the LLM.** Names, phones, emails, UPI ids, addresses and pincodes become placeholders before any model call; code checks every address word the model returns against the customer's own text. (Voice vendors are the exception; see "Known open issues".)
8. **No invented facts.** Prices, dates, links and order details come from the NDR and the TMS; a question we can't answer (hub pickup, refunds) gets an honest "not offered" and what we can do.
9. **The calendar is code.** Today to +3 days, no Sundays, no slot about to end.
10. **Humans can always take over.** A takeover silences the bot at once; abuse, repeated confusion, a change after a write and an unreachable TMS hand the conversation to the desk.

## Known open issues

Found while writing these docs. Fixed since: the missing scheduler (now a five-minute GitHub Action plus console nudges), STOP not closing the customer's other open orders, and STOP after a confirmed return not reaching the TMS. Still open:

- **Webhook not registered.** The signed receiver exists, but nothing calls `POST /v1/webhooks`, so intake is polling only.
- **Timeline payloads are not fully masked.** Inbound message previews are masked, but structured decisions (the proposed address, the pincode) and bot reply previews (an address read-back) carry address details. They stay in our Postgres, are shown only to signed-in desk users (and, for judge-mode demo chats only, to the visitor holding that chat's link), and never go to the LLM.
- **Voice calls send unmasked words to speech vendors.** Deepgram hears the caller's audio and Sarvam speaks our replies, including an address read-back and the customer's first name. Masking can't apply to audio; no vendor retention opt-out is configured in the worker. The legal line in the brief ("no customer phone numbers or addresses in third-party AI logs") is met for chat and every LLM call, not for calls.
- **Roman-script Tamil can end in English.** In the messy set, a few Roman-Tamil chats take the right action but their last reply comes in English.
- **"Kal" just after midnight.** Between 00:00 and 05:00 IST "kal" / "tomorrow" is taken as the next calendar day; the read-back names the weekday and date, which is the only guard.
- **Hub pickup is not offered.** The bot says so honestly; a brand that offers it would need a new TMS action.
