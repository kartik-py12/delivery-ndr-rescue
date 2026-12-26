<div align="center">

<img src="docs/images/banner.svg" width="860" alt="Delivery NDR Rescue: an AI agent that saves failed cash-on-delivery parcels">

<sub>Illustration of the chat flow; see the live links below for the real app.</sub>

</div>

# Dellivery NDR Rescue

**What it is, in three lines.**
1. When a courier files an NDR (non-delivery report) for a cash-on-delivery parcel, the agent reaches the customer on a WhatsApp-style chat, or a browser voice call if they don't reply, in English, Hindi, Hinglish or Tamil.
2. The model leads the conversation in its own words and fixes the cause: a new delivery slot, a corrected address with a pincode check, a switch to prepaid, or a confirmed return. Code checks every proposal and reply: the change is read back, needs a clear "yes", and is written to the Dellivery TMS exactly once, even when the TMS loses the response.
3. The NDR desk sees every conversation live, can take any of them over, and sees rescued %, time to resolve and ₹ cost per rescued shipment.

Chat and voice share one engine: the model holds the conversation on masked text; code owns the calendar, the promise guard, the yes check and every write.

- Docs: [docs/requirements-checklist.md](docs/requirements-checklist.md) (every requirement and evaluation item, its status and a one-minute check), [ARCHITECTURE.md](ARCHITECTURE.md) (diagrams, voice pipeline, data model, trade-offs, failure modes, safety rules), [docs/discovery.md](docs/discovery.md) (M1), [docs/walkthrough-prep.md](docs/walkthrough-prep.md) (wrong-reschedule role-play, scoping, week-1 metrics), [docs/requirements-traceability.md](docs/requirements-traceability.md) (each requirement to code and test names), [docs/tms-findings.md](docs/tms-findings.md) (what probing the sandbox taught us), [eval/README.md](eval/README.md) (eval method and persona review), [voice-agent/README.md](voice-agent/README.md) (the call worker).

## Live links

Base URL: **https://ndr-rescue-kartik.vercel.app**

| What | Where | Login |
|---|---|---|
| Landing page | [/](https://ndr-rescue-kartik.vercel.app/) | none |
| Judge mode | "Simulate a customer" card on the landing page. It creates a real NDR in the TMS sandbox (if the sandbox can't create one within 8 s, it uses a real open NDR with the chosen reason from our own tenant's feed) and opens a split view: customer chat on one side, the desk's view of the same conversation on the other. | none |
| Voice call | "Start a call" on the landing page. It rings in the browser (allow the microphone); the first ring can take 10 to 20 s while the free-plan worker wakes up. | none |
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
5. **Optional: the call (1 to 2 min).** Press "Start a call" on the landing page and pick up. Ask "why are you calling?", say "as soon as possible", then "yes". Try talking over the agent, or asking "please speak in Hindi" right after the booking line. The call appears in the console with the same timeline and a single TMS write.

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
npx vitest run                    # 1,246 tests in 48 files, no network. DB tests use TEST_DATABASE_URL
                                  # (default postgres://postgres@localhost:5433/ndr_test)
npm run typecheck
npm run eval                      # replays the 300 sample conversations, 160 hand-written and 100 messy ones, offline
npm run persona                   # 112 spoken-style persona scripts on chat and voice, judged like a caller would (eval/README.md)
npx tsx scripts/eval.ts --mode llm_first                   # the same sets through the LLM path with a stub model
npx tsx scripts/eval.ts --split heldout --mode llm_first   # held-out split, stub model
npx tsx scripts/eval-remote.ts    # real model, run server-side through POST /api/admin/eval (see eval/README.md)
npx tsx scripts/eval-split.ts     # regenerates data/splits.json (deterministic)
```

The voice worker has its own Python tests (48 test functions, no network or keys): `cd voice-agent && pip install -r requirements-dev.txt && pytest`.

The eval and persona commands rewrite `eval/report*` files (or the persona review); restore them with `git checkout eval/` if you don't mean to keep them.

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
| `SARVAM_API_KEY` | No | Turns on the model (Sarvam, OpenAI-compatible chat API): the conductor and the rules engine's model reading. Unset: rules only. |
| `LLM_MODEL` | No | Default `deepseekv4.1-flash-1214`. |
| `LLM_MODE` | No | `off` removes the LLM even when a key is set. |
| `NLU_MODE` | No | `rules`, `hybrid` or `llm_first`. Default `llm_first` with a key, `rules` without. |
| `PROMPT_VARIANT` | No | `skills` (default, smaller prompts) or `combined`. Rules engine only. |
| `AGENT_ENGINE` | No | Which brain new conversations get: `conductor` (default, model-led) or `rules` (the earlier rules-first engine, also the fallback when the model is unavailable). |
| `CONDUCTOR_MODEL` | No | The conductor's model on the same Sarvam key. Default `deepseekv4.1-flash-1214`; `glm5.3`, `sarvam-105b` and others are allowed (see `CONDUCTOR_MODELS` in `converse.ts`). |
| `EVAL_OPS_DAILY_INR` | No | Daily ₹ cap for live eval and simulation runs started from the signed-in console (`/api/admin/eval`, `/api/admin/sim`). Default 40. |
| `OPS_USERS` | No | `user:password` pairs, comma-separated. Default: the two demo logins above. |
| `DEMO_LOGIN` | No | `false` hides the one-click demo sign-in that shows while the built-in demo users are active. |
| `REPLY_MODE` | No | `template` turns model-worded replies off everywhere; the vetted templates go out as written (the per-brand Reply style does the same for one brand). |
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
| `DEEPGRAM_STT_MODEL`, `DEEPGRAM_STT_LANGUAGE_{EN,HI,HINGLISH,TA}` | No | Speech-to-text overrides (default Nova-3, `multi`), passed to the worker per call. |
| `SARVAM_TTS_MODEL_{EN,HI,TA}`, `SARVAM_TTS_SPEAKER_{EN,HI,TA}`, `SARVAM_TTS_PACE_{EN,HI,TA}` | No | Voice overrides. Default: `bulbul:v3` speaker `shubh` for English (en-IN), Hindi and Hinglish; `bulbul:v4-flash` `gokul_ta_narration` for Tamil; pace 1.1. |
| `TTS_PROVIDER_EN`, `DEEPGRAM_TTS_VOICE_{EN,HI,TA}`, `DEEPGRAM_TTS_SPEED_EN` | No | `TTS_PROVIDER_EN=deepgram` puts English back on Deepgram Aura-2 (`aura-2-apollo-en` by default). A Deepgram voice set for HI or TA wins over Sarvam. |

`EVAL_BASE_URL` and `EVAL_BUDGET_INR` are read only by `scripts/eval-remote.ts`. The voice worker's own variables are in `voice-agent/.env.example`.

## Grader test hooks (kept exactly)

Both routes exist only when `ENABLE_EVAL_HOOKS=true`. They run the same service code as the customer chat (`src/lib/conversation/service.ts`), so graders test the real path. They need no bearer token of ours: the only credential is the grader's own TMS sandbox key in the start request.

**`POST /api/eval/conversations`** with `{"awb": "...", "tms_api_key": "..."}`
Reads the shipment's NDR from the TMS sandbox with that key (`GET /v1/ndr?awb=`, open or closed), stores the key encrypted (AES-256-GCM), starts the conversation for that NDR's reason and returns `{"conversation_id", "messages": [{"text"}]}`. Calling it again for the same NDR returns the same conversation and the bot messages sent so far (idempotent per tenant and NDR). Errors: 401 if the TMS rejects the key, 404 if there is no NDR for the AWB, 502 if the TMS stays down.

**`POST /api/eval/conversations/{id}/messages`** with `{"text": "..."}`
Delivers one customer message and returns `{"messages": [{"text"}]}` only after the agent has finished acting on it, **including any TMS write-back**. Messages to one conversation are processed one at a time under a Postgres advisory lock, so two concurrent messages cannot both write.

**Copy-paste check** (needs `curl` and `jq`; makes one sandbox tenant and one conversation):

```bash
BASE=https://ndr-rescue-kartik.vercel.app
TMS=https://d2fx6o52qv8n2b.cloudfront.net

# Are the hooks on? {} answers 400 bad_request when they are, 404 not_found when they are off. Nothing is created.
curl -s -X POST "$BASE/api/eval/conversations" -H 'content-type: application/json' -d '{}'

# Your own sandbox key, and one open "couldn't reach me" NDR from it.
KEY=$(curl -s -X POST "$TMS/v1/sandbox/tenants" -H 'content-type: application/json' -d '{"name":"grader-check"}' | jq -r .api_key)
AWB=$(curl -s "$TMS/v1/ndr?status=open&per_page=50" -H "Authorization: Bearer $KEY" \
  | jq -r '[.data[] | select(.reason_code=="CUSTOMER_NOT_REACHABLE")][0].awb')

# Start: {"conversation_id": "...", "messages": [{"text": "..."}]}
CID=$(curl -s -X POST "$BASE/api/eval/conversations" -H 'content-type: application/json' \
  -d "{\"awb\":\"$AWB\",\"tms_api_key\":\"$KEY\"}" | tee /dev/stderr | jq -r .conversation_id)

# One customer message per call: {"messages": [{"text": "..."}]}. The first gets a read-back; "haan" writes.
curl -s -X POST "$BASE/api/eval/conversations/$CID/messages" -H 'content-type: application/json' -d '{"text":"kal shaam ko bhej do"}'
curl -s -X POST "$BASE/api/eval/conversations/$CID/messages" -H 'content-type: application/json' -d '{"text":"haan"}'

# The TMS now shows exactly one re-attempt.
curl -s "$TMS/v1/shipments/$AWB" -H "Authorization: Bearer $KEY" | jq '{status, next_attempt}'
```

If "kal" falls on a Sunday the bot offers the next allowed day in its read-back; "haan" books that day.

**Lost responses.** Each write's `Idempotency-Key` is `ndr-` + sha256(tenant | awb | action | canonical payload), so every retry of the same change, from any server instance, carries the same key. When a write fails ambiguously (5xx, dropped connection, timeout), the client reads the shipment back before doing anything else: if the change is already there, it is recorded as succeeded and never sent again; if not, it is resent with the same key. A write ledger in Postgres and a partial unique index allow at most one live re-attempt per shipment. The write budget inside the hook is 45 s (the function limit is 60 s). If the TMS still has not confirmed by then, the customer is told the change is noted, the conversation goes to the desk, and the `/api/cron/tick` job finishes the write later with the same key.

## Feature status

| Item | Status | Notes |
|---|---|---|
| **M1** Discovery note | Done | `docs/discovery.md`, under 2 pages. |
| **M2** TMS integration | Done | Retries with exponential backoff and full jitter, honours `Retry-After`, a sliding-window rate limiter shared through Postgres, pagination by `next_page` (pages capped at 50 by the TMS), deterministic idempotency keys, read-back verification, one re-attempt per shipment. Chaos tests: 200 shipments under 10% 500s and 20% lost responses get exactly one re-attempt each. |
| **M3** Conversation agent | Done | Model-led conversation (the conductor) with code guarding every action and reply; the rules engine takes a turn when the model is unavailable. Opening per NDR reason, reply language per message, structured outcome, read-back before any write, landmark asked once, polite close on refusal or abuse. One reminder after silence, then hand-off: it runs from the periodic tick, which a scheduled GitHub Action nudges every five minutes (`/api/cron/nudge`, at most once a minute). |
| **M4** Write-back and timeline | Done | Re-attempt, address, prepaid switch, RTO and opt-out writes. A per-shipment timeline of every NDR, message (masked previews), decision, TMS call, retry, verification and write, shown in the console. |
| **M5** Ops console | Done | Live queue with filters and saved views, conversation view with timeline and per-turn reasoning, takeover and hand-back, desk messages, metrics (contacted, resolved, rescued %, time to resolve, cost per rescue). |
| **M6** Safety | Done for chat; two gaps | PII masked before every LLM call; inbound message previews in the timeline are masked. Every reply the model writes passes the guard before it is sent: no promises in 4 languages, the customer's script, a length cap, and a read-back that names the change; the model gets one retry with the reason, then a fixed line goes out. A hedge ("let me think") never writes. STOP opts out locally (hashed phone, permanent) and in the TMS. Gaps: on a voice call the speech-to-text and text-to-speech providers hear and speak unmasked words, and structured address decisions in the timeline are not masked (desk-only); see `docs/requirements-checklist.md` S2 and M6b. |
| **G1** Eval harness and ₹ per rescue | Done | Pack, two hard sets and a 100-chat messy set with a hidden split, run offline and live, with an LLM tone grader. See "Accuracy and cost". |
| **G2** Per-brand config | Done | Reply style (Conversational or Guided, with the cost difference shown), tone, allowed actions, languages, reminder timing, re-attempt window, slots, off-topic and unclear limits, blocked phrases, template overrides. Versioned with diff and restore; a brand can only tighten the guardrails. |
| NDR intake by polling | Done | The tick polls the open-NDR feed and starts conversations for NDRs less than 30 minutes old (the brief's SLA). |
| NDR webhook | Partial | Signed receiver at `/api/webhooks/tms/{tenant}`, deduped by NDR id. Nothing registers it with the TMS yet (`TmsClient.registerWebhook` is unused), so polling does all the work. |
| **Bonus** Voice call for non-repliers | Done, deployed | After the reminder goes unanswered the chat offers a call that rings in the browser (no phone network); the homepage also has a one-click "Start a call". Worker in `voice-agent/` (LiveKit Agents on Kartik's LiveKit Cloud project, Deepgram Nova-3 `multi` speech-to-text, Sarvam Bulbul voices: one Indian speaker, `shubh`, for English, Hindi and Hinglish, and a Tamil voice) has no LLM of its own and runs the same engine through `/api/voice/turn`. A call opens in about 40 words with who is calling, the parcel, why, the AI and transcript notice and one question; answers "why are you calling?", "how soon?" and side questions; books the earliest slot on "as soon as possible"; speaks each turn as one short utterance with spoken dates ("tomorrow, Saturday", never "two five December"); can be interrupted (0.8 s and two words), drops its own voice as echo, and keeps listening about 5 s after its last line so "please speak in Hindi" or "repeat that" still gets an answer. It switches language only on a clear signal. |
| **Bonus** Pincode serviceability | Done | Every pincode goes through `GET /v1/pincodes/{p}` before the read-back. When a pincode is missing or wrong, an offline India Post directory suggests likely pincodes for the place the customer named (never adopted without the customer sending it). |
| **Bonus** Tamil and Hindi script | Done | Replies in Devanagari, Tamil script, Romanised Hinglish or English, matching each message. |

## Accuracy and cost

<!-- EVAL-RESULTS -->
**Results at a glance.** Offline rows were run on 25 Dec 2026 on the code at the commit that carries this README (no network, fixed clocks, rules or a stub model). Live rows used the real model on the deployed app on the dates shown, before the 25 Dec evening voice and engine changes; they have not been re-run since.

| What | Result | Command or source |
|---|---|---|
| Unit, integration, chaos and Postgres tests | **1,246 of 1,246 pass** (48 files) | `npx vitest run` |
| Voice worker tests | 48 test functions | `cd voice-agent && pytest` |
| Sample pack, 300 conversations, rules only | **300/300** right action, language and promise guard | `npm run eval` |
| Sample pack, real model, live (24 Dec) | dev **150/150**, held-out **150/150** | `scripts/eval-remote.ts` |
| Hand-written set, 96 | 96/96 (rules) | `npm run eval` |
| Hard set, 64 phrasings the rules miss | rules 56/64 action (55 full pass); stub model 64/64; real model, live (24 Dec) **64/64** | `npm run eval`, `--mode llm_first` |
| Messy set, dev 68 (hedges, complaints, typos) | offline rules 66/68 action, 65/68 full pass; real model, live (25 Dec, before fixes) 64/68 | `npm run eval` |
| Messy set, hidden 32 (never tuned on) | offline rules **32/32 action**, 29/32 full pass (three Roman-Tamil chats end with an English line); real model, live (25 Dec, run once) 30/32 | `npm run eval` |
| Persona review, 112 spoken-style scripts (incl. three of the founder's 25 Dec calls and 66 messy ones: interruptions, talking to someone else, changes of mind, scam/OTP worries, STT slips) on chat and voice, rules, stub model and an "eager" stub that reads any ok/haan/continue as yes | **642/642 runs pass**, no critical or major finding; no write without a fresh read-back in any run | `npm run persona` |
| Model cost | ₹0.067 per conversation, **₹0.11 per rescued shipment** on the pack; ₹0.25 to ₹0.30 on the messy set | live runs, `/ops/metrics` |

**Why there is a second, messier set.** The first numbers below (100% on the pack) were true but too kind: the pack and the hard set are tidy chats, and a conversation passed on its final write alone. Kartik's first real test on 25 Dec broke in three ways those sets never covered. "hmm sochta hu" (I'll think) was read as a yes and switched his order to prepaid, his complaint got no apology, and the reply ignored what he said. So we wrote 100 messy chats (`data/messy_conversations.jsonl`: hedges, complaints, side questions, changes of mind, typos, four languages and Roman Tamil) and split them 68 dev, 32 hidden. A chat passes only if the TMS write is exactly right, including **no write** after a hedge. A separate LLM grader scores tone from 1 to 5 against five criteria: acknowledges feelings, right language and script, no promises, clear next step, natural. It also checks for an apology wherever the chat calls for one.

**Messy set, live, 25 Dec 2026** (same model, `llm_first`, run on the deployed app one conversation at a time). Both reply styles are graded on the same run. The action is the same in both by construction, because replies are worded after the turn has decided what to do.

| Split | Chats | Right action | Conversational tone | Guided tone | Apology when expected |
|---|---|---|---|---|---|
| Hidden (run once, untouched) | 32 | **30 (93.8%)** | 4.53 / 5, all criteria met in 29 | 4.41 / 5, all criteria met in 28 | 7 of 7 in both |
| Dev (used while fixing) | 68 | **64 (94.1%)** | 4.53 / 5, all criteria met in 63 | 4.50 / 5, all criteria met in 64 | given where expected |

With rules alone (offline, no model) the same set scored about 80% on action and gave 0 of 30 apologies before the fixes; it now scores 94.1% on dev and 96.9% on hidden.

**After the messy-set run.** Five failures were fixed afterwards; see "What failed, and what we did" below. The numbers in the table stay as measured, before the fixes.

**Cost per reply style, hidden split.** Reading messages costs ₹0.133 per chat. Conversational adds ₹0.027 per chat for the wording, which is checked before sending: the same dates, amounts and links, no promises, and the same question, or the fixed reply goes out. 17 of the 32 hidden chats end in a re-attempt, address fix or prepaid switch, so it comes to **₹0.25 per rescue in Guided and ₹0.30 in Conversational**. These chats are longer and full of hedges that rightly end with no write, so this is higher than the pack's ₹0.11. The brand rules screen shows this difference next to the Reply style switch. Grading cost ₹0.019 per chat per style, for evals only.

**Tidy sets, live run, 24 Dec 2026, real model** (`deepseekv4.1-flash-1214`, reasoning off, `NLU_MODE=llm_first`, skills prompt), run on the deployed app in batches of 25 through `GET /api/admin/eval`. A conversation passes only when the TMS write (or no write) is exactly right, the reply language matches and the promise guard finds nothing.

| Set | Conversations | Full pass | Notes |
|---|---|---|---|
| Sample pack, dev split | 150 | **150 (100%)** | used while tuning |
| Sample pack, held-out split | 150 | **150 (100%)** | never looked at while tuning |
| Hard hand-written set (rules alone then: 79.7%; now 87.5%) | 64 | **64 (100%)** | 63/64 on the first run; the miss ("naalai kaalaila", Tamil in Roman script) became a rule, a prompt line and a regression test, then passed |

By action on the 300 pack conversations: reattempt 97, address update 55, prepaid 31, return 26, no reply 21, close politely 20, redirect 18, no promise 17, opt-out 15, all at 100%. By language: English 94, Hinglish 88, Hindi 69, Tamil 49, all at 100%.

**Skills prompt vs one combined prompt.** On the hard set both scored 25/25 on the same batch, but the combined prompt used 2.3x the input tokens (276k vs 122k for 25 conversations, ₹4.30 vs ₹2.16). We kept the skills prompt.

**Cost.** The 300 pack conversations cost ₹20.1 in model tokens: **₹0.067 per conversation** and about **₹0.11 per rescued shipment** (183 of the 300 end in a re-attempt, address fix or prepaid switch). One model call takes about 0.8 s (p50), 1.5 s for the first call on a cold instance.

**Rate limits.** Running batches back to back made the provider return bursts of 429. Each one is now waited out inside a 6-second budget; if the budget runs out, the rules' reading stands, so no conversation failed because of it.
<!-- /EVAL-RESULTS -->

**Speed (25 Dec 2026, measured by `/api/health?deep=1` on production).** Functions first ran in Washington while the database is in Singapore, so every query took 213 ms. Moving functions to Singapore (`vercel.json`, next to the database and close to India) cut a query to 2 ms: the queue read went from 430 ms to 7 ms, the "Needs a human" view from 427 ms to 4 ms, 30-day metrics from 1,960 ms to 53 ms, and the activity feed from 218 ms to 3 ms. A chat reply is now almost all model time (about 1 s). After that change, a rerun scored 150/150 on the held-out split and 64/64 on the hard set.

What is already measured offline (deterministic, no network, `npm run eval`): the 300 sample conversations score 100% on action, reply language and the promise guard with rules alone, and so do 96 harder hand-written variants. A second hand-written set of 64 phrasings the rules miss scored 79.7% on action with rules alone on 24 Dec and 87.5% (56/64) on 25 Dec; with a stub model that reads each turn correctly, the LLM path reaches 100%, which proves the masking, arbitration and date code lose nothing but says nothing about the real model's accuracy. Estimated model cost with the default prompt: about ₹0.029 per customer turn (`deepseekv4.1-flash-1214` at ₹14 in and ₹55 out per million tokens). The console's `/ops/metrics` computes the live ₹ cost per rescued shipment from recorded token usage.

## What failed, and what we did

Every fix below came with regression tests. The founder's calls are replayed turn by turn on chat and voice: calls 1, 2 and the 20:33 call in `tests/agent.kartik-calls.test.ts`, the 19:31 call in `tests/agent.language-switch.test.ts`, and the first three as persona scripts (`K1` to `K3` in `src/lib/eval/persona-scripts.ts`).

**First chat test (25 Dec, morning).** "hmm sochta hu" ("I'll think") was read as a yes and switched the order to prepaid; a complaint got no apology; the reply ignored what was said; "Address change karna hai" got a day question; the console was slow. Fixes: a hedge never writes and a complaint gets one apology (`3de6ea0`), model-worded replies checked against the template (`29952af`), an address-change intent without details (`6745e17`), functions moved next to the database in Singapore (`ed3105c`: a query went from 213 ms to 2 ms), and a 100-chat messy set with a hidden split (`04e7d34`).

**Messy set, live run.** On hidden: MSY013 (the customer asks to pick up from the hub, then sends a new address; the bot handed off instead of reading it back) and MSY060 ("haan online hi kar deta hu link bhejo" confirmed the waiting slot instead of switching to prepaid). On dev: three address lines that were not exact (a correction, "Flat 17 not 7"; "Ghar no 22" read as "no 22"; a trailing "aur kal shaam ko hi bhejna" kept in the line). All five were fixed after the runs, with regression tests written in other words, and a live recheck of those five chats passed. The numbers in the table stay as measured, before the fixes. With rules alone the set now takes the right action in 97.1% of dev and 100% of hidden chats.

**The founder's browser calls (25 Dec, IST).** These were the first real calls, and they showed the gap between tidy test chats and how people talk.

| Call | What went wrong | What we changed |
|---|---|---|
| 19:20, English | The opening never said why it was calling. "Deliver it as soon as possible" and "they deliver it ASAP" got the same day question three times. "Are you dumb or what?" closed the call. Nothing booked. | "Why are you calling?" gets who we are, the parcel and the reason, in other words when asked again (`9860663`, `c86581a`, `d9767ea`); the opening says why (`e4e811e`). ASAP, "nearest day", "kitni jaldi" book the earliest open slot, read back for a yes (`0992094`). Abuse has levels: a mild insult at the bot is heard once and the call carries on; severe abuse, or an insult that says "leave me alone", still closes; the third abusive turn closes. No question is asked twice in a row in the same words. |
| 19:23, Hindi | "I was in a meeting, couldn't pick up" was read as a complaint, got an apology and "deliver another day or return it to Wakefit?" (twice). "Kitni jaldi?" was not answered. Today's evening was offered at 19:25. "Pagal hai kya ... deliver karo" closed the call. | An excuse is not a complaint; the return question goes only to someone who refused (`0992094`). Today's slot is no longer offered 90 minutes before it ends, and a single remaining slot is read back instead of asked (`SLOT_LEAD_MIN`). "पच्चीस को" is a date (`4babd8b`). "Pagal hai kya? Deliver karo" now gets the earliest slot read back instead of a hang-up. |
| Both | It sounded like an IVR: two separate sentences per turn with a gap, "two eight December", "(AWB ending 5888)" read out, comma-heavy chat wording, slow. | Each turn is one utterance (`843c63f`); spoken wording per template and spoken dates such as "tomorrow, Saturday" (`0ac30db`, `f2169bf`, `11a7858`, `31064de`); a 40-word opening; a quicker voice and a short human filler on slow turns (`1f8326d`, `0634ae3`); off-script turns may be reworded by the model in spoken style, under the same checks (`739c98e`). |
| 19:31, Hindi | "twenty sixth ... morning ... afternoon mein jaana hai" was read back as an afternoon. "Yes. Go ahead." flipped the call to English and to a different voice. "Please speak in Hindi", said over the booking line, was never heard. | Ordinal dates as speech-to-text writes them, and a slot the caller is out for is dropped (`9cc4704`). English uses the same Indian voice as Hindi (`64e7f85`). The language switches only on a clear request or a real sentence in the other language (`3e14429`). Every line can be interrupted, and the call keeps listening about 5 s after its last line, answering up to three more turns without a second write (`58adeab`, `1b41c94`). |
| 20:33, English | The booking was written on "Okay. Wait. Wait... I was talking with someone else. Continue, please." The read-back had been sent two turns earlier, and the founder never gave a clear yes to it. | The write itself now refuses unless the agent's previous message was the read-back of exactly this change and the yes carries no hesitation ("wait", "hold on", "talking to someone", "ruko", "ek minute" ...). It reads the change back again instead; a plain yes right after a read-back still books at once (`eda7c23`). |

**Still open.** Roman-script Tamil chats can end with an English line (right action, wrong language). On a call, Deepgram and Sarvam hear and speak unmasked words. Tamil call lines are still the chat wording, and Hindi and Tamil copy needs a native speaker's review. "Kal" said between midnight and 5 AM is taken as the next calendar day (the read-back names the weekday and date). The webhook receiver is not registered. Re-attempt success needs delivery scans the sandbox does not provide. Details and owners: `docs/requirements-checklist.md`.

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
- 25 Dec, after his test calls: the English call voice is the same Indian speaker as the Hindi one; the agent must ask for his approval (a clear yes to a read-back) before any reschedule; test with conversations that sound like real people, not happy paths.

**Day by day.**
- **24 Dec.** Read the pack, wrote the discovery note, probed the sandbox, built the TMS client, engine, console, grader hooks and eval harness, deployed to Vercel, and ran the pack and hard set against the real model (about ₹45 of model credit).
- **25 Dec.** Kartik tested the chat in the morning and made four browser calls in the evening (see "What failed, and what we did"). Claude ran several coding agents in parallel, each on its own branch and clone: shared-engine fixes, voice wording and timing, the persona simulator, the voice worker, the messy set and docs. A lead agent merged the branches, with the full vitest suite, the type check and both offline evals required to stay green. New today: the messy set and its LLM tone grader, model-worded replies, the persona simulator (`npm run persona`, scripted callers offline, not live people), the spoken-call layer (`speakable.ts`, `phrasebook.ts`), the Sarvam Indian-English voice, barge-in and the listening window, the language-switch gate, abuse levels, ASAP handling and the read-back write guard.

**AI at runtime.** Since the evening of 25 Dec the model leads each conversation (`src/lib/agent/conductor/`, see ARCHITECTURE "One customer turn"). Each turn it gets the chat so far, the shipment facts, the NDR reason and courier remark, the brand's rules and the exact days and slots that can be booked, all with names, phones, addresses and pincodes replaced by placeholders, and it returns JSON: what to say, in which language, and one action (propose a re-attempt, an address, a prepaid switch or a return; confirm; hand off; opt out; close). Code then checks the action and the reply: only listed days and slots, a complete address with a serviceable pincode, actions the brand allows, no promises in any language, the customer's script, a length cap, and for a confirm, a live read-back of exactly that change and a clear yes. A refused answer goes back to the model once with the reason; if it is refused again, a fixed line goes out. Code also picks the reply language for the turn, so one misheard line can't flip a Hindi chat to English. Only `execute()` writes to the TMS, once per conversation. If the model fails, times out (4.5 s on chat, 3.5 s on a call) or returns bad JSON, the earlier rules engine takes that turn with the same write guard.

Why the change. Kartik's calls on 25 Dec with the earlier design (rules read the message, the model helped read it, templates replied) looped on the same question, ignored "why?", offered Monday while Saturday was open and booked on "Ja, alles gut". He asked for the model to have the freedom to hold the conversation, with code keeping only the hard rules. Replayed on his real calls, the rules engine passed 6 of 17 and the conductor 16 of 16.

On a call the same rules hold, plus: the worker has no model of its own; the model is told it is speaking (short sentences, spoken dates) and replies are capped at 260 characters. Speech-to-text (Deepgram) and text-to-speech (Sarvam) are third-party AI services: they receive the caller's audio and the words we speak, unmasked.
