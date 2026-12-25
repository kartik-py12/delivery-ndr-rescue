# Architecture

One Next.js 16 app (App Router, TypeScript) on Vercel, one Postgres database (Neon), and an optional LiveKit voice worker. Every way in (grader hooks, customer chat, voice turns, ops console, cron tick) goes through one conversation service, so what the graders test is what a customer gets.

Code map: `src/lib/tms` (TMS client, ledger, limiter, poller), `src/lib/agent/conductor` (the model-led turn: prompt, model call, guard, language), `src/lib/agent` (the rules engine used as fallback, templates, calendar, promise guard), `src/lib/conversation/service.ts` (glue: locks, persistence, timeline), `src/lib/voice` (call sessions, the turn API, spoken wording), `src/lib/pii` (masking), `src/lib/ops` (console queries and metrics), `src/lib/eval` (eval runner, grader, persona simulator), `src/app` (routes and pages), `voice-agent/` (Python LiveKit worker, no LLM), `db/migrations` (schema).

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
    E["Conductor<br/>model-led turn, guard on every<br/>action and reply, one write path"]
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

Since 25 Dec the model leads the conversation (`src/lib/agent/conductor/`). Each turn it gets the whole chat so far, the shipment and the NDR reason, the brand's rules and the exact list of days and slots that can be booked, and it decides what to say and which change, if any, to propose. Code no longer scripts the turn. It does three things: it decides the reply language, it checks every proposal and every reply before anything changes or reaches the customer, and it alone writes to the TMS.

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer or grader
  participant SVC as Conversation service
  participant PG as Postgres
  participant CON as Conductor
  participant G as Guard (code)
  participant LLM as LLM (masked)
  participant TMS as TMS client and sandbox

  C->>SVC: message (chat, grader hook or voice turn)
  SVC->>PG: BEGIN, pg_advisory_xact_lock("conv:{id}"), load conversation, last 30 messages
  alt a desk agent has taken over
    SVC-->>C: nothing (bot_paused)
  end
  SVC->>CON: handleTurn(context + history, state, text)
  CON->>G: forced actions first: STOP opts out, a brand's blocked phrase hands off (no model call)
  CON->>CON: reply language for this turn (code: one misheard line can't flip a Hindi chat)
  CON->>CON: mask names, phones, addresses and pincodes in the history, the message and the courier's note
  CON->>LLM: system prompt (reason, shipment, brand rules, bookable days, stage, pending change) + masked chat
  LLM-->>CON: JSON {reply, language, action, flags}
  CON->>G: check the action and the reply
  alt refused (a day that can't be booked, a promise, wrong script, a yes that isn't clear ...)
    CON->>LLM: the same turn again with the guard's feedback (once)
    LLM-->>CON: new JSON
    CON->>G: check again; if refused again, the guard's own fallback line is sent
  end
  alt action = propose_* (day and slot, address, prepaid, return)
    G->>TMS: GET /v1/pincodes/{p} for an address
    CON-->>C: the model's read-back (the guard appends the exact change if the reply doesn't name it)
  else action = confirm
    G->>G: is the previous message the read-back of exactly this change, and is this a clear yes?
    CON->>TMS: write(awb, action): ledger claim, Idempotency-Key, verify on a lost response
  else none / handoff / opt_out / close
    CON-->>C: the model's reply, or the desk hand-off, opt-out or close lines
  end
  alt the model is down, slow or returns bad JSON
    CON->>CON: the rules engine (engine.ts) takes this turn, with the same write guard
  end
  SVC->>PG: messages, state, timeline (decision types, guard verdicts, TMS calls), COMMIT
  SVC-->>C: replies
```

What the model decides, and what code still decides:

| The model decides | Code decides (the guard and the write path) |
|---|---|
| What to say, in its own words, including answering "why are you calling?", side questions and complaints | The reply language for the turn (an explicit request switches at once; a move back to English needs two English messages in a row) |
| Which change to propose, from what the customer said ("deliver ASAP" → the earliest bookable slot; "my flat number is wrong" → an address) | Which days and slots exist: today to today+3 (a brand can shorten it), no Sundays, no slot that ends within 90 minutes. A day or slot not on the list is refused |
| When the customer has said yes, and when to hand off, close or opt out | Whether that yes counts: the previous agent message must be the read-back of exactly this change, and the yes must be clear (no hedge, "wait", "hold on", "talking to someone", a condition or a new detail). A yes heard in the wrong language, as speech-to-text noise, never counts |
| How to read the change back | That a read-back names the change: if the model's reply leaves out the day, slot, pincode or switch, the exact read-back is added |
| | No promises (refunds, discounts, compensation, guarantees, exact times) in four languages, and the customer's script |
| | Exactly one TMS write per conversation; a later change goes to the desk |
| | STOP, the brand's blocked phrases, and a 14-turn cap before a person takes over |

Why this design. On 25 Dec the founder's calls with the earlier design (rules read the message, a model helped read it, templates replied) went badly: the agent asked the same question three times, did not answer "why?", offered Monday while Saturday was open and booked on "Ja, alles gut". The cause was that code scripted each step and the model only filled in text, so anything off-script looped. The conductor turns this round: the model holds the conversation and code holds the rules that protect the customer and the TMS. Measured on the founder's real calls replayed turn by turn, the rules engine passed 6 of 17 and the conductor 16 of 16 (see the README for the full numbers).

Rules that still hold on every turn, whatever the model says:

- **Read back, then a fresh, clear yes, then one write.** `execute()` is the only path to the TMS and refuses unless the change is read back and live and the yes is clear. If the model proposes the same change again after a clear yes, that is taken as the yes (the guard's confirm check still decides).
- **A hedge never writes.** "Let me think", "sochta hu", "baad mein bataunga", "hmm" keep the read-back open.
- **No PII to the model.** Names, phones, emails, UPI ids, addresses and pincodes are placeholders in everything the model sees; replies and address actions are unmasked by code afterwards. A placeholder the conversation never had is refused, never sent or written.
- **Abuse closes politely.** An insult with "leave me alone", "dimaag mat khao" or "stop wasting my time" closes the chat with the desk's contact and no write.
- **A close without a write always leaves a way back** to a person.
- **Model failure is invisible to the customer.** A timeout (4.5 s on chat, 3.5 s on a call), an HTTP error or bad JSON hands that turn to the rules engine, which has the same write guard (`conductor_fallback_rules` on the timeline).
- **The engine is fixed when a conversation starts** (`state.engine`). New conversations use the conductor; `AGENT_ENGINE=rules` switches new ones back to the rules engine, and the grader hook accepts `"engine": "rules"` to compare the two.

## Chat and voice share one engine

There is one brain. The grader hooks, the web chat, the judge view and the voice worker all call `handleInbound` in `src/lib/conversation/service.ts`, which runs `handleTurn` in `src/lib/agent/turn.ts` under the conversation's lock. Only the channel tag differs (`eval`, `chat` or `voice`): on a call the model is told it is speaking (one or two short sentences, spoken dates), the reply cap is 260 characters instead of 600, and the model budget is shorter. The rules and the write path are the same.

| Layer | File | What it does | What it may not do |
|---|---|---|---|
| Conductor | `src/lib/agent/conductor/conductor.ts` | Runs the turn: forced actions, language, masking, the model call, the guard, one retry, then apply | Write without the guard |
| Prompt | `conductor/prompt.ts` | The reason, shipment facts, brand rules, bookable days, stage and pending change, plus a few worked examples, in about 2,600 tokens | Carry raw PII |
| Model call | `conductor/converse.ts` | Sarvam `deepseekv4.1-flash`, reasoning off, strict JSON schema; `CONDUCTOR_MODEL` picks another model on the same key | Run past its budget |
| Guard | `conductor/guard.ts` | Checks each action (bookable day and slot, complete address, serviceable pincode, allowed by the brand, a live read-back and a clear yes) and each reply (promises, script, length, read-back named) | Be skipped |
| Language | `conductor/language.ts` | The turn's reply language, from the message and the one before | Flip on a single noisy line |
| The write | `execute()` | The only TMS write; refuses a second write | Write twice |
| Fallback | `engine.ts` (the earlier rules engine) | Takes a turn when the model is unavailable | — |
| TMS client | `src/lib/tms/*` | Idempotency key, ledger claim, rate limit, retries, read-back verification (below) | Double-book a re-attempt |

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
- **Spoken wording.** On a call the conductor's prompt asks for spoken replies (one or two short sentences, dates as "tomorrow, Saturday"). After that, `src/lib/voice/phrasebook.ts` maps the fixed lines a call can still hear (the guard's fallback lines, the booking line, the rules engine's templates) to how a phone agent says them (no "Reply Yes to confirm"); `speakable.ts` turns dates into "tomorrow, Saturday" or a weekday (never "25 December", which a voice reads as "two five"), "₹399" into "399 rupees", pincodes and phone numbers into digits said one by one, drops emoji, brackets and the AWB, and keeps Devanagari and Tamil as they are. A reply no entry matches is still spoken in its chat wording, so the phrasebook can only improve a line, never drop one; `tests/voice.spoken.test.ts` renders the real templates through it.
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
| The model leads the conversation; code guards every action and reply | The earlier design (rules decide each step, templates reply, the model only helps read) was safe but looped and sounded like an IVR on real calls. Letting the model hold the conversation fixed that (founder's calls replayed: 6/17 → 16/16). Brands bill Dellivery for promises, so "never promises a refund", the calendar and the write stay in code: the guard refuses a promise, an unbookable day or an unclear yes, and the model tries once more with the guard's feedback before a fixed line goes out. Cost: about ₹0.05 per turn instead of ₹0.03, and every turn waits for the model (0.5 to 1.5 s). |
| Voice reuses the chat engine instead of a voice LLM | One set of rules, guards and tests for both channels; a spoken yes and a typed yes are the same event. Cost: the brain was built for typed chat, and the founder's first calls exposed gaps in spoken input (why are you calling, ASAP, excuses, mild insults), now fixed in the shared engine, and a voice layer (phrasebook, spoken dates) had to be added. |
| One Indian voice (Sarvam `shubh`) for English, Hindi and Hinglish | A caller who switches language keeps the same person on the line, and the founder preferred it to the US-accented English voice. Cost: every call's speech uses Sarvam credit. |
| Keep the rules engine as the fallback | The rules engine scores 300/300 on the sample pack offline and needs no network, so a model outage costs wording quality, never a booking. It has the same write guard. |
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
| LLM down, slow, rate-limited or returns bad JSON | The conductor's model call has 4.5 s on chat and 3.5 s on a call, with a retry inside that budget. Past it, the rules engine takes the turn (`conductor_fallback_rules` on the timeline); the write guard is the same. The reply is a template instead of the model's own words. |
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
2. **No promises.** No refund, discount, cashback, free delivery, compensation, guarantee or "won't happen again", in any language (`conductor/guard.ts` checks every model reply with `findForbiddenPromises`; brand overrides validated).
3. **No blame.** Neither the courier nor the customer is blamed; a complaint gets one apology and the fix.
4. **Read back, then a fresh yes, then one write.** No TMS write without a read-back in the previous agent message and a clear yes with no hedge or hesitation; exactly one write per conversation; a later change goes to the desk.
5. **Never double-book.** Deterministic idempotency key per (tenant, AWB, action, payload), a ledger claim before the POST, one live re-attempt per shipment, read-back before any resend.
6. **STOP wins.** Read by rules before any model call; permanent hashed-phone opt-out, TMS opt-out, no message ever again, the same phone's other open conversations closed too.
7. **No PII to the LLM.** Names, phones, emails, UPI ids, addresses and pincodes become placeholders in everything the model sees (history, message, courier note, pending change); code unmasks the reply and the address afterwards and refuses a placeholder the conversation never had. (Voice vendors are the exception; see "Known open issues".)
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
