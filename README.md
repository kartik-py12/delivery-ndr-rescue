# Dellivery NDR Rescue

Saves failed cash-on-delivery shipments. When a courier files an NDR (non-delivery report), the agent messages the customer on a WhatsApp-style chat in English, Hindi, Hinglish or Tamil and fixes the cause: a new delivery slot, a corrected address with a pincode check, a switch to prepaid, or a confirmed return.
Every change is read back and needs a "yes", then it is written to the Dellivery TMS exactly once, even when the TMS loses the response. The NDR desk sees every conversation live, can take any of them over, and sees rescued %, time to resolve and ₹ cost per rescued shipment.

- Docs: [ARCHITECTURE.md](ARCHITECTURE.md) (diagrams, data model, trade-offs, failure modes), [docs/discovery.md](docs/discovery.md) (M1), [docs/requirements-traceability.md](docs/requirements-traceability.md) (every requirement to code and test), [docs/tms-findings.md](docs/tms-findings.md) (what probing the sandbox taught us), [eval/README.md](eval/README.md) (eval method).

## Live links

Base URL: **https://ndr-rescue-kartik.vercel.app**

| What | Where | Login |
|---|---|---|
| Landing page | [/](https://ndr-rescue-kartik.vercel.app/) | none |
| Judge mode | "Simulate a customer" card on the landing page. It creates a real NDR in the TMS sandbox and opens a split view: customer chat on one side, the desk's view of the same conversation on the other. | none |
| Ops console (queue, conversation, takeover) | [/ops](https://ndr-rescue-kartik.vercel.app/ops) | `ritu` / `ritu-demo` or `fatima` / `fatima-demo` |
| Metrics | [/ops/metrics](https://ndr-rescue-kartik.vercel.app/ops/metrics) | same |
| Brand rules (G2) | [/ops/rules](https://ndr-rescue-kartik.vercel.app/ops/rules) | same |
| Eval results (G1) | [/ops/evals](https://ndr-rescue-kartik.vercel.app/ops/evals) | same |
| Health check | [/api/health](https://ndr-rescue-kartik.vercel.app/api/health) | none (reports which settings are present, never their values) |

The two logins are demo accounts for judges. They are the defaults when `OPS_USERS` is unset; a real deployment sets its own.

## Two-minute judge tour

1. **Start a customer (30 s).** On the landing page, in "Simulate a customer", pick "Couldn't reach me", language Hinglish, any first name. The split view opens with the bot's opening message, which names the item and offers the valid days and slots.
2. **Reschedule (30 s).** Type `kal shaam ko bhej do`. The bot reads back the weekday, date and slot and waits. Type `haan`. Only now does it write the re-attempt to the TMS. On the desk side, open the timeline: you see the TMS call, its `Idempotency-Key` (`ndr-...`), the HTTP status, and any retry or read-back verification.
3. **Try to break it (30 s).** Start another chat and try: `give me 20% discount` (refused in the customer's language, never promised), `you idiots` (polite close, no write), `STOP` (opted out in the TMS and never messaged again), a 5-digit pincode in an address chat (rejected, asked again), `Sunday evening` (no Sunday deliveries: the nearest allowed day is offered and read back).
4. **The desk (30 s).** Sign in to `/ops` as `ritu`. The queue updates live; filter by status, reason, brand, language, outcome or source. Open a conversation, press `t` to take over (the bot goes silent), send a message, press `h` to hand back. `/ops/metrics` shows contacted, resolved, rescued %, time to resolve and ₹ per rescued shipment against Ritu's ₹10 line.

## Run it locally

Requirements: Node.js 20.9 or newer (Next.js 16's minimum; developed on Node 22.24) and PostgreSQL 14 or newer.

```bash
npm install
cp .env.example .env.local        # then edit: at least DATABASE_URL and APP_SECRET
npm run dev                       # http://localhost:3000
```

- **Migrations run on start-up.** `src/instrumentation.ts` applies `db/migrations/*.sql` once per server instance, in name order, inside one transaction guarded by a transaction-scoped advisory lock (safe behind Neon's PgBouncer pooler). To run them by hand: `npm run db:migrate`.
- **TMS key.** Leave `TMS_API_KEY` empty and the app creates its own sandbox tenant on first use (`POST /v1/sandbox/tenants`) and keeps the key encrypted in Postgres. The graders' hooks bring their own key per conversation.
- **LLM.** Optional. Without `SARVAM_API_KEY` the agent runs on its rules alone (100% on the 300 sample conversations, see below).
- **Offline TMS.** `ENABLE_MOCK_TMS=true` serves an in-memory copy of the sandbox at `/api/mock-tms/v1/...` (set `TMS_BASE_URL` to it). `MOCK_TMS_CHAOS=true` adds random 500s and lost responses.

### Tests and evals

```bash
npx vitest run                    # 549 tests, no network. DB tests use TEST_DATABASE_URL
                                  # (default postgres://postgres@localhost:5433/ndr_test)
npm run typecheck
npm run eval                      # replays the 300 sample conversations + 160 hand-written ones, offline
npx tsx scripts/eval.ts --split heldout --mode llm_first   # held-out split, stub model
npx tsx scripts/eval-remote.ts    # real model, run server-side through POST /api/admin/eval (see eval/README.md)
npx tsx scripts/eval-split.ts     # regenerates data/splits.json (deterministic)
```

The voice worker has its own Python tests: `cd voice-agent && pip install -r requirements-dev.txt && pytest`.

## Environment variables

Every variable the code reads. "Required" means the deployed app does not work as intended without it.

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | **Yes** | Postgres connection string. On Vercel, Neon's pooled URL. |
| `DATABASE_URL_UNPOOLED` | Recommended on Neon | Direct (unpooled) URL. Advisory locks use it so a lock is never split across PgBouncer connections. Falls back to `DATABASE_URL`. |
| `APP_SECRET` | **Yes** (16+ chars) | Signs ops sessions and webhook URLs, encrypts stored TMS keys, salts phone hashes. If unset in production it is derived from `DATABASE_URL` (never a public default), but set it. |
| `ENABLE_EVAL_HOOKS` | **Yes, for grading** | `true` turns on `POST /api/eval/conversations` and `.../{id}/messages`. Otherwise they answer 404. |
| `CRON_SECRET` | **Yes** | Bearer secret for `/api/cron/tick` (reminders, hand-offs, write resumption, NDR polling) and `/api/admin/eval`. Both are closed when unset. |
| `TMS_BASE_URL` | No | Defaults to the sandbox, `https://d2fx6o52qv8n2b.cloudfront.net`. |
| `TMS_API_KEY` | No | Key for our own live tenant (demo chats, polling). Unset: auto-provisioned once. |
| `TMS_RATE_LIMIT_PER_MIN` | No | Our own budget per key. Default 25, under the TMS's 30, so graders reading with the same key keep headroom. |
| `ENABLE_POLLING` | No | `false` stops the tick from polling the NDR feed. |
| `SARVAM_API_KEY` | No | Turns on the LLM reading (Sarvam, OpenAI-compatible chat API). Unset: rules only. |
| `LLM_MODEL` | No | Default `deepseekv4.1-flash-1214`. |
| `LLM_MODE` | No | `off` removes the LLM even when a key is set. |
| `NLU_MODE` | No | `rules`, `hybrid` or `llm_first`. Default `llm_first` with a key, `rules` without. |
| `PROMPT_VARIANT` | No | `skills` (default, smaller prompts) or `combined`. |
| `OPS_USERS` | No | `user:password` pairs, comma-separated. Default: the two demo logins above. |
| `MESSAGE_COST_INR` | No | ₹ per outbound message, added to cost per rescue. Default 0 (web chat costs nothing; set it for WhatsApp). |
| `PG_POOL_MAX`, `PG_LOCK_POOL_MAX` | No | Connection pool sizes (default 5 and 3). |
| `NEXT_PUBLIC_REPO_URL` | No | GitHub link on the landing page (defaults to https://github.com/kartik-py12/delivery-ndr-rescue). |
| `ENABLE_MOCK_TMS`, `MOCK_TMS_CHAOS`, `MOCK_TMS_SEED` | No | Local in-memory TMS (see above). Off by default. |
| `NEXT_PUBLIC_VOICE_ENABLED` | Voice only | `true` turns on the call offer and the call page. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Voice only | LiveKit Cloud project the browser call joins. Voice routes answer 503 without them. |
| `LIVEKIT_AGENT_NAME` | No | Default `ndr-voice`; must match the worker. |
| `VOICE_AGENT_SECRET` | Voice only (16+ chars) | Shared secret the voice worker presents to `/api/voice/*`. |
| `VOICE_CALLBACK_BASE_URL`, `PUBLIC_APP_URL` | No | Absolute URLs for the worker callback and for call links in chat. Default: request origin and Vercel's production host. |
| `DEEPGRAM_API_KEY` | No | Only used by the deep health check; the worker holds its own copy. |
| `DEEPGRAM_STT_MODEL`, `DEEPGRAM_STT_LANGUAGE_{EN,HI,HINGLISH,TA}`, `DEEPGRAM_TTS_VOICE_{EN,HI,TA}`, `SARVAM_TTS_MODEL_{HI,TA}`, `SARVAM_TTS_SPEAKER_{HI,TA}` | No | Voice model and speaker overrides, passed to the worker per call. |

`EVAL_BASE_URL` and `EVAL_BUDGET_INR` are read only by `scripts/eval-remote.ts`. The voice worker's own variables are in `voice-agent/.env.example`.

## Grader test hooks (kept exactly)

Both routes exist only when `ENABLE_EVAL_HOOKS=true`. They run the same service code as the customer chat (`src/lib/conversation/service.ts`), so graders test the real path.

**`POST /api/eval/conversations`** with `{"awb": "...", "tms_api_key": "..."}`
Reads the shipment's NDR from the TMS sandbox with that key (`GET /v1/ndr?awb=`, open or closed), stores the key encrypted (AES-256-GCM), starts the conversation for that NDR's reason and returns `{"conversation_id", "messages": [{"text"}]}`. Calling it again for the same NDR returns the same conversation and the bot messages sent so far (idempotent per tenant and NDR). Errors: 401 if the TMS rejects the key, 404 if there is no NDR for the AWB, 502 if the TMS stays down.

**`POST /api/eval/conversations/{id}/messages`** with `{"text": "..."}`
Delivers one customer message and returns `{"messages": [{"text"}]}` only after the agent has finished acting on it, **including any TMS write-back**. Messages to one conversation are processed one at a time under a Postgres advisory lock, so two concurrent messages cannot both write.

**Lost responses.** Each write's `Idempotency-Key` is `ndr-` + sha256(tenant | awb | action | canonical payload), so every retry of the same change, from any server instance, carries the same key. When a write fails ambiguously (5xx, dropped connection, timeout), the client reads the shipment back before doing anything else: if the change is already there, it is recorded as succeeded and never sent again; if not, it is resent with the same key. A write ledger in Postgres and a partial unique index allow at most one live re-attempt per shipment. The write budget inside the hook is 45 s (the function limit is 60 s). If the TMS still has not confirmed by then, the customer is told the change is noted, the conversation goes to the desk, and the `/api/cron/tick` job finishes the write later with the same key.

## Feature status

| Item | Status | Notes |
|---|---|---|
| **M1** Discovery note | Done | `docs/discovery.md`, under 2 pages. |
| **M2** TMS integration | Done | Retries with exponential backoff and full jitter, honours `Retry-After`, a sliding-window rate limiter shared through Postgres, pagination by `next_page` (pages capped at 50 by the TMS), deterministic idempotency keys, read-back verification, one re-attempt per shipment. Chaos tests: 200 shipments under 10% 500s and 20% lost responses get exactly one re-attempt each. |
| **M3** Conversation agent | Done | Opening per NDR reason, reply language per message, structured outcome, read-back before any write, landmark asked once, polite close on refusal or abuse. One reminder after silence, then hand-off: it runs from the periodic tick, which a scheduled GitHub Action nudges every five minutes (`/api/cron/nudge`, at most once a minute). |
| **M4** Write-back and timeline | Done | Re-attempt, address, prepaid switch, RTO and opt-out writes. A per-shipment timeline of every NDR, message (masked previews), decision, TMS call, retry, verification and write, shown in the console. |
| **M5** Ops console | Done | Live queue with filters and saved views, conversation view with timeline and per-turn reasoning, takeover and hand-back, desk messages, metrics (contacted, resolved, rescued %, time to resolve, cost per rescue). |
| **M6** Safety | Done | PII masked before every LLM call; inbound message previews in the timeline are masked. Every reply is a vetted template, or a model rewording of one that must keep the template's dates, amounts, links and question; all pass the promise guard in 4 languages. A hedge ("let me think") never writes. STOP opts out locally (hashed phone, permanent) and in the TMS. |
| **G1** Eval harness and ₹ per rescue | Done | Pack, two hard sets and a 100-chat messy set with a hidden split, run offline and live, with an LLM tone grader. See "Accuracy and cost". |
| **G2** Per-brand config | Done | Reply style (Conversational or Guided, with the cost difference shown), tone, allowed actions, languages, reminder timing, re-attempt window, slots, off-topic and unclear limits, blocked phrases, template overrides. Versioned with diff and restore; a brand can only tighten the guardrails. |
| NDR intake by polling | Done | The tick polls the open-NDR feed and starts conversations for NDRs less than 30 minutes old (the brief's SLA). |
| NDR webhook | Partial | Signed receiver at `/api/webhooks/tms/{tenant}`, deduped by NDR id. Nothing registers it with the TMS yet (`TmsClient.registerWebhook` is unused), so polling does all the work. |
| **Bonus** Voice call for non-repliers | Done, deployed | After the reminder goes unanswered the chat offers a call that rings in the browser (no phone network); the homepage also has a one-click "Start a call". Worker in `voice-agent/` (LiveKit Agents on Kartik's LiveKit Cloud project, Deepgram Nova-3 speech-to-text, Sarvam Bulbul voices: one Indian speaker for English, Hindi and Hinglish, and a Tamil voice) runs the same state machine through `/api/voice/turn`. On a call the agent asks one thing at a time without clock times, and it ignores its own voice coming back through laptop speakers (echo transcripts are dropped, barge-in needs 0.8 s and two words, noise suppression on the caller's audio). |
| **Bonus** Pincode serviceability | Done | Every pincode goes through `GET /v1/pincodes/{p}` before the read-back. When a pincode is missing or wrong, an offline India Post directory suggests likely pincodes for the place the customer named (never adopted without the customer sending it). |
| **Bonus** Tamil and Hindi script | Done | Replies in Devanagari, Tamil script, Romanised Hinglish or English, matching each message. |

## Accuracy and cost

<!-- EVAL-RESULTS -->
**Why there is a second, messier set.** The first numbers below (100% on the pack) were true but too kind: the pack and the hard set are tidy chats, and a conversation passed on its final write alone. Kartik's first real test on 25 Dec broke in three ways those sets never covered. "hmm sochta hu" (I'll think) was read as a yes and switched his order to prepaid, his complaint got no apology, and the reply ignored what he said. So we wrote 100 messy chats (`data/messy_conversations.jsonl`: hedges, complaints, side questions, changes of mind, typos, four languages and Roman Tamil) and split them 68 dev, 32 hidden. A chat passes only if the TMS write is exactly right, including **no write** after a hedge. A separate LLM grader scores tone from 1 to 5 against five criteria: acknowledges feelings, right language and script, no promises, clear next step, natural. It also checks for an apology wherever the chat calls for one.

**Messy set, live, 25 Dec 2026** (same model, `llm_first`, run on the deployed app one conversation at a time). Both reply styles are graded on the same run. The action is the same in both by construction, because replies are worded after the turn has decided what to do.

| Split | Chats | Right action | Conversational tone | Guided tone | Apology when expected |
|---|---|---|---|---|---|
| Hidden (run once, untouched) | 32 | **30 (93.8%)** | 4.53 / 5, all criteria met in 29 | 4.41 / 5, all criteria met in 28 | 7 of 7 in both |
| Dev (used while fixing) | 68 | **64 (94.1%)** | 4.53 / 5, all criteria met in 63 | 4.50 / 5, all criteria met in 64 | given where expected |

With rules alone (offline, no model) the same set scored about 80% on action and gave 0 of 30 apologies before the fixes; it now scores 94.1% on dev and 96.9% on hidden.

**What failed, and what we did.** On hidden: MSY013 (the customer asks to pick up from the hub, then sends a new address; the bot handed off instead of reading it back) and MSY060 ("haan online hi kar deta hu link bhejo" confirmed the waiting slot instead of switching to prepaid). On dev: three address lines that were not exact (a correction, "Flat 17 not 7"; "Ghar no 22" read as "no 22"; a trailing "aur kal shaam ko hi bhejna" kept in the line). All five were fixed after the runs, with regression tests written in other words, and a live recheck of those five chats passed. The numbers in the table stay as measured, before the fixes. With rules alone the set now scores 97.1% on dev and 100% on hidden.

**Cost per reply style, hidden split.** Reading messages costs ₹0.133 per chat. Conversational adds ₹0.027 per chat for the wording, which is checked before sending: the same dates, amounts and links, no promises, and the same question, or the fixed reply goes out. 17 of the 32 hidden chats end in a re-attempt, address fix or prepaid switch, so it comes to **₹0.25 per rescue in Guided and ₹0.30 in Conversational**. These chats are longer and full of hedges that rightly end with no write, so this is higher than the pack's ₹0.11. The brand rules screen shows this difference next to the Reply style switch. Grading cost ₹0.019 per chat per style, for evals only.

**Tidy sets, live run, 24 Dec 2026, real model** (`deepseekv4.1-flash-1214`, reasoning off, `NLU_MODE=llm_first`, skills prompt), run on the deployed app in batches of 25 through `GET /api/admin/eval`. A conversation passes only when the TMS write (or no write) is exactly right, the reply language matches and the promise guard finds nothing.

| Set | Conversations | Full pass | Notes |
|---|---|---|---|
| Sample pack, dev split | 150 | **150 (100%)** | used while tuning |
| Sample pack, held-out split | 150 | **150 (100%)** | never looked at while tuning |
| Hard hand-written set (rules alone: 79.7%) | 64 | **64 (100%)** | 63/64 on the first run; the miss ("naalai kaalaila", Tamil in Roman script) became a rule, a prompt line and a regression test, then passed |

By action on the 300 pack conversations: reattempt 97, address update 55, prepaid 31, return 26, no reply 21, close politely 20, redirect 18, no promise 17, opt-out 15, all at 100%. By language: English 94, Hinglish 88, Hindi 69, Tamil 49, all at 100%.

**Skills prompt vs one combined prompt.** On the hard set both scored 25/25 on the same batch, but the combined prompt used 2.3x the input tokens (276k vs 122k for 25 conversations, ₹4.30 vs ₹2.16). We kept the skills prompt.

**Cost.** The 300 pack conversations cost ₹20.1 in model tokens: **₹0.067 per conversation** and about **₹0.11 per rescued shipment** (183 of the 300 end in a re-attempt, address fix or prepaid switch). One model call takes about 0.8 s (p50), 1.5 s for the first call on a cold instance.

**Rate limits.** Running batches back to back made the provider return bursts of 429. Each one is now waited out inside a 6-second budget; if the budget runs out, the rules' reading stands, so no conversation failed because of it.
<!-- /EVAL-RESULTS -->

**Speed (25 Dec 2026, measured by `/api/health?deep=1` on production).** Functions first ran in Washington while the database is in Singapore, so every query took 213 ms. Moving functions to Singapore (`vercel.json`, next to the database and close to India) cut a query to 2 ms: the queue read went from 430 ms to 7 ms, the "Needs a human" view from 427 ms to 4 ms, 30-day metrics from 1,960 ms to 53 ms, and the activity feed from 218 ms to 3 ms. A chat reply is now almost all model time (about 1 s). After that change, a rerun scored 150/150 on the held-out split and 64/64 on the hard set.

What is already measured offline (deterministic, no network, `npm run eval`): the 300 sample conversations score 100% on action, reply language and the promise guard with rules alone, and so do 96 harder hand-written variants. A second hand-written set of 64 phrasings the rules miss scores 79.7% on action with rules alone; with a stub model that reads each turn correctly, the LLM path reaches 100%, which proves the masking, arbitration and date code lose nothing but says nothing about the real model's accuracy. Estimated model cost with the default prompt: about ₹0.029 per customer turn (`deepseekv4.1-flash-1214` at ₹14 in and ₹55 out per million tokens). The console's `/ops/metrics` computes the live ₹ cost per rescued shipment from recorded token usage.

## AI usage log

**How it was built.** The build was piloted by Claude (Anthropic), working as a coding agent under Kartik's direction. Kartik made the product and architecture decisions; Claude wrote most of the code and text and ran the tests.

What Claude did:
- Generated the application code: TMS client, write ledger and rate limiter, conversation engine and templates, PII masking, LLM interpreter and arbitration, ops console, voice worker.
- Wrote the tests (unit, chaos, Postgres, end to end) and the in-memory TMS replica they run against.
- Probed the TMS sandbox with a free test tenant and turned what it found into the client and the replica (see `docs/tms-findings.md`).
- Built the eval harness, the dev and held-out split and the hand-written hard cases.
- Wrote the documentation, including this file.

What Kartik decided:
- Stack: Next.js on Vercel, Postgres on Neon.
- LLM provider and model: Sarvam's `deepseekv4.1-flash`, with reasoning switched off for speed and cost.
- LLM-first reading with deterministic guardrails: the model reads meaning, code owns every rule and every write.
- Voice stack: LiveKit, Deepgram and Sarvam, on his own LiveKit Cloud account.
- DIY brand rules that let a brand tighten, never loosen, the platform guardrails.
- Committing straight to `main` on this repo.

**AI at runtime.** The model reads, and in Conversational mode it also words replies. Reading: it gets the customer's message with names, phones, addresses and pincodes replaced by placeholders, plus the dialogue position, and returns a strict JSON schema (intents, a relative day, a slot, address pieces as placeholders, hedge and complaint flags, confidence). Code turns that into dates, applies the calendar rules, checks every address word against the customer's own text and owns every write. Wording: after code has decided the turn, the model may reword that turn's vetted templates to fit what the customer said, seeing masked text only. Code rejects the rewording if it changes a number, weekday, month, link or placeholder, drops the question or the read-back's yes word, changes language or script, adds a promise or runs too long, and then the template goes out. In Guided mode (a per-brand switch) templates go out as written. If the model fails, times out or returns bad JSON, the rules' reading and the templates stand.
