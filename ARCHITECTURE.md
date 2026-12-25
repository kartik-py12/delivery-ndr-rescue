# Architecture

One Next.js 16 app (App Router, TypeScript) on Vercel, one Postgres database (Neon), and an optional LiveKit voice worker. Every way in (grader hooks, customer chat, voice turns, ops console, cron tick) goes through one conversation service, so what the graders test is what a customer gets.

Code map: `src/lib/tms` (TMS client, ledger, limiter, poller), `src/lib/agent` (engine, rules NLU, LLM interpreter, arbitration, templates, guard, calendar), `src/lib/conversation/service.ts` (glue: locks, persistence, timeline), `src/lib/pii` (masking), `src/lib/ops` (console queries and metrics), `src/app` (routes and pages), `voice-agent/` (Python LiveKit worker), `db/migrations` (schema).

## System

```mermaid
flowchart LR
  subgraph Customers
    CC["Customer chat<br/>/c/{token}, judge view /demo/{token}"]
    VB["Browser call<br/>/call/{token}"]
  end
  G["Grader hooks<br/>/api/eval/conversations"]
  VW["Voice worker (LiveKit)<br/>Deepgram STT, Deepgram / Sarvam TTS<br/>no LLM"]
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
- **Confirm before write.** A write happens only when a read-back is pending and the customer says yes. An LLM "yes" with nothing pending is ignored and recorded, and so is a one- or two-word reply that only the model reads as yes. A message that names another choice ("haan, online kar deta hu" while a slot waits) starts a new read-back instead of confirming the old one.
- **One write per conversation.** After a write, a change request goes to the desk instead of a second write.
- **Arbitration** (`src/lib/agent/arbitrate.ts`): a rules STOP ends the turn before any model call; "stop wasting my time" stays abuse, never opt-out; the model's opt-out counts only at confidence 0.7 or more; rules win on a single explicit day without a correction, the model wins on corrections ("not tomorrow, day after") and on time-of-day meaning ("after 6" is evening); address fields the model returns are dropped if they hold a word the customer never wrote; script decides the language (Devanagari, Tamil). Any model failure leaves the rules' reading in place (`llm_fallback_rules` on the timeline).
- **IST calendar** (`src/lib/agent/time.ts`): today to today+3 (a brand can shorten it), no Sundays, no slot that has already ended today (morning ends 12:00, afternoon 16:00, evening 20:00 IST). A bad request gets the nearest valid day or slot, read back for a yes.

## Data model

All tables are in `db/migrations/001_init.sql`, `002_tms.sql` and `003_rules.sql`.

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
| Replies from vetted templates, never model text | Brands bill Dellivery for promises. Templates in four languages plus a promise guard make "never promises a refund" a property of the code, not of a prompt. Cost: less natural variety. |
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
| Instance dies mid-write | The ledger row stays `pending`. The next attempt for that change, or the tick after a minute, reads the shipment first and does not resend a write that landed. |

## Known open issues

Found while writing these docs. Fixed since: the missing scheduler (now a five-minute GitHub Action plus console nudges), STOP not closing the customer's other open orders, and STOP after a confirmed return not reaching the TMS. Still open:

- **Webhook not registered.** The signed receiver exists, but nothing calls `POST /v1/webhooks`, so intake is polling only.
- **Timeline payloads are not fully masked.** Inbound message previews are masked, but structured decisions (the proposed address, the pincode) and bot reply previews (an address read-back) carry address details. They stay in our Postgres, are shown only to signed-in desk users (and, for judge-mode demo chats only, to the visitor holding that chat's link), and never go to the LLM.
- **Hub pickup is not offered.** The bot says so honestly; a brand that offers it would need a new TMS action.
