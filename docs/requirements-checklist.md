# Requirements checklist (for judges)

Every requirement and evaluation item the organisers gave, with an honest status, where it lives and how to check it in under a minute. Sources: the problem statement and submission form on the India AI Open portal (quoted, since they are not in the pack), the pilot pack's `client_brief.md` and `kickoff_transcript.md`. Status is **met**, **partly** or **not met**. Checked against the code on 25 Dec 2026; numbers are from that day's offline runs unless marked live.

Deeper mapping from each requirement to functions and test names: [requirements-traceability.md](requirements-traceability.md).

## Three-line summary (draft for the form: about 60 words, 420 of the 600 characters allowed)

```
Messages or calls each customer whose COD delivery failed, in English, Hindi, Hinglish or Tamil, and fixes it: new slot, checked address, prepaid or return.
Next.js + Postgres + LiveKit: an LLM reads masked text, code decides; every change is read back, confirmed, then written to the TMS exactly once; desk console with takeover and ₹/rescue.
Next: WhatsApp Business API, delivery-scan metrics, native-speaker review.
```

## Count

83 rows (some areas appear twice: once as the organisers' requirement, once as an evaluation area or a client quote).

| Status | Rows |
|---|---|
| Met | 71 (H3, X1 and E8 are met in code; their live behaviour needs a check on the deployed site) |
| Partly | 10 (F2, P2, M6b, E6, B1, B6, K12, S1, S2, A3) |
| Not met | 1 (B10: re-attempt success is not measured) |
| Not checked here | 1 (F4: the live link in a private window) |

Gaps, in order of risk for judging:

1. **Voice and third-party AI logs (partly).** The chat path masks names, phones, addresses and pincodes before any LLM call. A voice call cannot: the caller's audio goes to Deepgram for speech-to-text and the spoken replies (including an address read-back) go to Sarvam for text-to-speech, unmasked. No vendor data-retention opt-out is set in the worker. See row S2.
2. **Roman-script Tamil replies (partly).** In the messy set, 3 hidden Roman-Tamil chats and 1 dev Tamil chat take the right action but end with a reply in English. Action accuracy is unaffected; the language check fails. See row A3.
3. **Time to first contact is not on the console (partly).** The poller only starts chats for NDRs under 30 minutes old and the tick runs every minute at most, but the console does not show NDR-to-first-message time, and the GitHub schedule that nudges the tick is best-effort. See rows B1 and W2.
4. **Re-attempt success and RTO rate are not measured (not met / partly).** They need delivery scans from the TMS, which the sandbox does not provide. See row B10.
5. **Voice cost is not in ₹ per rescue (partly).** The figure covers LLM tokens and messaging only; Deepgram, Sarvam TTS and LiveKit minutes are not counted. See row K12.
6. **Commits across the 5 days (partly).** Commits exist on 24 and 25 Dec only so far. See row F2.
7. **Webhook receiver not registered (partly).** Polling does all intake, which the problem statement allows ("webhook or polling"). See row P2.
8. **The chat opening does not say it is automated (partly).** Calls disclose in the greeting; chat discloses when asked. See row S1.
9. **Timeline payloads not fully masked (partly).** Structured address decisions in `events` carry the address; they stay in our Postgres and are shown only to signed-in desk users. See row M6b.

## Submission form ("Before you submit")

| # | Requirement (quoted) | Status | Where | Check in under a minute |
|---|---|---|---|---|
| F1 | "Public repo, created after 21 Dec, 12 AM." | Met | github.com/kartik-py12/delivery-ndr-rescue; first commit `c61b6af`, 24 Dec 16:12 UTC | `git log --reverse --format='%h %ad' \| head -1` |
| F2 | "Repo is public, with commits across the 5 days" | Partly | Commits on 24 Dec (51) and 25 Dec (70+). The build started on 24 Dec, so 21 to 23 Dec have none, and that can't be changed honestly. | `git log --format=%ad --date=short \| sort \| uniq -c` |
| F3 | "No secrets in the repo or its history" | Met (scanned) | `.env*` is git-ignored; only `.env.example` and `voice-agent/.env.example` (names only) are tracked. A pattern scan of every added line in history for Neon, Sarvam, OpenAI-style, LiveKit and Stripe-style keys found 0 matches. `voice-agent/livekit.toml` holds the LiveKit project subdomain and agent id, which are identifiers, not secrets. | `git ls-files \| grep -i env`; a scanner such as gitleaks over the history |
| F4 | "Live link works in an incognito window" | Not checked here | https://ndr-rescue-kartik.vercel.app (the custom domain is public; `*.vercel.app` deployment URLs sit behind Vercel login) | Open it in a private window |
| F5 | "README.md: setup, .env.example, test logins, feature status, AI usage log" | Met | [README.md](../README.md): "Run it locally", "Environment variables", "Live links" (demo logins), "Feature status", "AI usage log" | Skim the headings |
| F6 | "ARCHITECTURE.md: diagram, data model, trade-offs" | Met | [ARCHITECTURE.md](../ARCHITECTURE.md): two mermaid diagrams plus the voice pipeline, data model table, trade-offs, failure modes, safety rules | Open it on GitHub (mermaid renders) |
| F7 | "Required endpoints and tool names kept exactly" | Met | `src/app/api/eval/conversations/route.ts`, `src/app/api/eval/conversations/[id]/messages/route.ts`: paths, bodies and response shapes exactly as specified | See H1 to H3 |

## Test hooks (problem statement, "Test hooks our automated tests use")

| # | Requirement (quoted) | Status | Where | Check |
|---|---|---|---|---|
| H1 | "POST /api/eval/conversations with {"awb", "tms_api_key"} ... returns {"conversation_id", "messages": [{"text"}]}" | Met | `src/app/api/eval/conversations/route.ts` -> `startConversation` in `src/lib/conversation/service.ts`; idempotent per (tenant, NDR) | README "Grader test hooks" curl example; `tests/service.e2e.test.ts` "start is idempotent per NDR" |
| H2 | "POST /api/eval/conversations/{id}/messages with {"text"} ... returns {"messages": [{"text"}]} once it has finished acting on it (including any TMS write-back)" | Met | `.../[id]/messages/route.ts` -> `handleInbound` with a 45 s write budget, under a per-conversation advisory lock | `tests/service.e2e.test.ts` "reschedules once, in Hinglish, and writes exactly one REATTEMPT to the TMS" (the TMS shows the write when the call returns) |
| H3 | "enable them with an env flag on your deployment" | Met in code; live flag not checked here | `ENABLE_EVAL_HOOKS=true` (`evalHooksEnabled` in `src/lib/http/errors.ts`); otherwise 404 | `curl -s -X POST <site>/api/eval/conversations -H 'content-type: application/json' -d '{}'` answers `400 bad_request` when the hooks are on and `404 not_found` when off; it touches nothing |
| H4 | "Our tests run against a TMS that sometimes loses the response to a write that succeeded." | Met | Deterministic `Idempotency-Key`, write ledger, read-back before any resend (`src/lib/tms/client.ts`, `ledger.ts`, `verify.ts`, `resume.ts`) | `tests/tms.chaos.test.ts`: 200 shipments, 10% 500s and 20% lost responses, exactly one re-attempt each |
| H5 | "We play customers in English, Hinglish, Hindi and Tamil, then check the TMS." | Met | Templates and NLU in all four; per-message language | `npm run eval`: 300/300 sample conversations, every language |

## Architecture expected (problem statement)

| # | Requirement (quoted) | Status | Where | Check |
|---|---|---|---|---|
| P1 | "NDR events from the TMS (webhook or polling) → agent orchestrator → customer channel → TMS write-back → ops console" | Met | Polling `src/lib/tms/poller.ts` from the tick; engine `src/lib/agent/engine.ts`; chat `/c/{token}`; write-back `src/lib/tms/client.ts`; console `/ops` | ARCHITECTURE.md "System" diagram |
| P2 | Webhook as an intake path | Partly | Signed receiver `src/app/api/webhooks/tms/[tenant]/route.ts`, deduped by NDR id, but `TmsClient.registerWebhook` is never called, so polling does all the work | `grep -rn registerWebhook src` shows only the definition |
| P3 | "a WhatsApp-style web chat you build" | Met | `/c/{token}` (customer) and `/demo/{token}` (judge split view) | Landing page, "Simulate a customer" |

## Mandatory M1 to M6 (problem statement, "Core requirements")

| # | Requirement (quoted) | Status | Where | Check |
|---|---|---|---|---|
| M1 | "Discovery note (docs/discovery.md, max 2 pages): users, today's process, success metrics (RTO rate, re-attempt success), scope and non-scope, risks." | Met | [docs/discovery.md](discovery.md), 74 lines, sections 1 to 7 | Open it |
| M2a | "a client with retries and backoff" | Met | `client.ts` `call`/`backoff`: up to 8 attempts, exponential with full jitter, deadlines; 4xx permanent | `tests/tms.client.test.ts` "retries 500s with backoff and then succeeds" |
| M2b | "rate limiting" | Met | `src/lib/tms/rateLimiter.ts`: sliding 60 s log in Postgres, 25/min of the TMS's 30; 429 `Retry-After` blocks every instance | `tests/tms.pg.test.ts` "never grants more than the limit in a sliding window, even to concurrent instances" |
| M2c | "pagination" | Met | `iterateNdr` follows `next_page` (50 cap), poller dedupes by `ndr_id` | `tests/tms.client.test.ts` "follows next_page over uneven pages without assuming a page size" |
| M2d | "idempotent write-backs (no double reschedules)" | Met | Key `ndr-` + sha256(tenant, awb, action, canonical payload); partial unique index: one live re-attempt per shipment; read-back before resend | `tests/tms.chaos.test.ts` "200 shipments each get exactly one re-attempt"; console `/ops/metrics` "double re-attempts" (must be 0) |
| M3a | "starts the right conversation for each failure reason" | Met | `startConversation` in `engine.ts`, one opening per reason | `npm run eval` (all five reasons) |
| M3b | "replies in the customer's language" | Met | `src/lib/agent/nlu/lang.ts`, arbitration language rule, templates in en/hi/hinglish/ta; a switch needs a clear signal (`shouldSwitchLanguage`) | `tests/agent.language-switch.test.ts`; see A3 for the Roman-Tamil gap |
| M3c | "collects a structured outcome (new slot, corrected address with pincode check, landmark, switch to prepaid)" | Met | `reattemptFlow`, `addressFlow` (pincode checked with `GET /v1/pincodes/{p}`, landmark asked once), `prepaidFlow` | `tests/agent.engine.test.ts` "address fixes"; `tests/service.e2e.test.ts` "rejects a 5-digit pincode, then writes the corrected address once" |
| M3d | "Confirms it back." | Met | `propose` + `execute`: a write needs a yes to the read-back sent in the immediately previous agent message, with no hesitation words | `tests/agent.kartik-calls.test.ts` "Kartik's 20:33 call: no write without a fresh read-back and a clear yes" |
| M3e | "Sends one reminder if there's no reply." | Met | `reminder`/`noReplyHandoff` run by `/api/cron/tick`, nudged every 5 min by `.github/workflows/tick.yml` and by open consoles | `tests/service.e2e.test.ts` "sends one reminder after silence, then hands the conversation to the desk" |
| M3f | "Closes politely on refusal or abuse." | Met | Refusal: one gentle check, then RTO. Abuse has levels: severe, or an insult that says "leave me alone", closes politely; a mild insult ("are you dumb?") is heard once and the chat carries on; the third abusive turn closes | `tests/agent.asap-abuse-slots.test.ts` "abuse: mild frustration does not end the conversation"; `tests/service.e2e.test.ts` "abuse closes politely without any write-back" |
| M4a | "outcomes update the TMS (re-attempt scheduled, address updated, RTO confirmed)" | Met | `toWriteAction` in `service.ts`; also prepaid and opt-out writes | `tests/service.e2e.test.ts` end-to-end writes |
| M4b | "A per-shipment timeline of every event." | Met | `events` table, written by the `Timeline` class; `src/components/ops/Timeline.tsx` | Judge mode: the desk side shows each TMS call with its `Idempotency-Key`, status and verification |
| M5a | "live list with filters" | Met | `/ops`, `QueueView.tsx` (polling), `src/lib/ops/filters.ts` | Sign in as `ritu` / `ritu-demo`, filter by reason or language |
| M5b | "conversation view" | Met | `/ops/c/{id}`: messages, timeline, per-turn reasoning cards | Open any conversation |
| M5c | "human takeover" | Met | Takeover, send, release routes under `/api/ops/conversations/[id]/`; bot silent while held | Press `t` in a conversation, send, press `h`; `tests/service.e2e.test.ts` "human takeover pauses the bot until it is handed back" |
| M5d | "metrics (contacted, resolved, rescued %, time to resolve)" | Met | `src/lib/ops/metrics.ts`, `/ops/metrics` (also replied, hand-offs, TMS health, ₹ per rescue). The metrics SQL has no automated test. | Open `/ops/metrics` |
| M6a | "PII masked in LLM prompts" | Met (chat and every model call) | `src/lib/pii/mask.ts` before every reading and rewording call | `tests/agent.arbitrate.test.ts` "captured request bodies hold no phone, address line, name or pincode" plus its positive control |
| M6b | "... and logs" | Partly | Inbound previews masked, API key and pincode kept out of TMS events; but structured address decisions and address read-back previews in `events` are not masked (desk-only, never sent to a model) | `tests/pii.mask.test.ts` "redacts sensitive keys and masks free text in structured logs"; ARCHITECTURE.md "Known open issues" |
| M6c | "Never promises refunds or discounts." | Met | `src/lib/agent/guard.ts` on every reply (refund, discount, cashback, free, compensation, guarantee, in 4 languages); model rewordings rejected if they fail it; brand overrides validated | `tests/agent.guard.test.ts`; in judge mode type `give me 20% discount` |
| M6d | ""STOP" opts the customer out." | Met | Rules STOP before any model call; hashed phone on a permanent list; TMS `opt-out`; the same phone's other open chats close too | `tests/service.e2e.test.ts` "STOP opts out in the TMS, then the bot never replies and a new NDR for that phone is suppressed"; type `STOP` in judge mode |

## Good to have and bonus

| # | Requirement (quoted) | Status | Where | Check |
|---|---|---|---|---|
| G1a | "Eval harness on the 300 sample conversations (outcome accuracy)" | Met | `scripts/eval.ts`, `src/lib/eval/runner.ts`, dev/held-out split; live runs through `/api/admin/eval`; `/ops/evals` | `npm run eval` (prints 300/300 in a few seconds) |
| G1b | "₹ cost per rescued shipment" | Met for chat | `llm_usage` table, `cost` block in `metrics.ts`; README "Accuracy and cost" (₹0.11 per rescue on the pack, ₹0.25 to ₹0.30 on the messy set) | `/ops/metrics` cost card against the ₹10 line; see K12 for voice |
| G2 | "Config per brand: tone, allowed actions, languages." | Met | `src/lib/brands/config.ts`, `src/lib/ops/rules.ts`, `/ops/rules` (versioned, diff, restore; a brand can only tighten guardrails) | Open `/ops/rules`, change a brand's tone, see the version history |
| X1 | "Outbound voice call for customers who don't reply." | Met (in code; the live call not checked here) | Offer after the unanswered reminder (`src/lib/voice/escalate.ts`), `/call/{token}`, `/api/voice/*`, worker in `voice-agent/` | Landing page "Start a call"; `tests/voice.e2e.test.ts` "greets with the AI notice, reschedules on a spoken yes, writes once to the TMS and hangs up" |
| X2 | "A pincode serviceability check." | Met | `checkPincode` (`GET /v1/pincodes/{p}`) before every address read-back; India Post directory suggests pincodes for a named place | Judge mode: send an address with a 5-digit pincode |
| X3 | "Replies in Tamil or Hindi script." | Met | Devanagari and Tamil-script templates | `tests/service.e2e.test.ts` "switches to prepaid in Tamil and replies in Tamil script" |

## Evaluation checklist (problem statement, with points)

| # | Area: "what we look for" (points) | Status | Evidence |
|---|---|---|---|
| E1 | Discovery and scoping: "Realistic scope, measurable metrics" (10) | Met | `docs/discovery.md`; scoping trade-offs and week-1 metrics in `docs/walkthrough-prep.md` |
| E2 | TMS integration: "Retries, limits, pagination, idempotency under failures" (15) | Met | M2 rows; `docs/tms-findings.md` (19 probed behaviours, two of them double-booking traps) |
| E3 | Conversation agent: "Right outcome, multilingual, edge cases (hidden conversations)" (20) | Met, with a gap | Live real model: pack held-out 150/150, hard set 64/64, messy hidden 30/32 right action (README). Offline today: messy hidden 32/32 action, 29/32 full pass (Roman Tamil, A3) |
| E4 | Write-back: "Correct, idempotent, full timeline" (15) | Met | M4 rows; chaos tests; ledger |
| E5 | Ops console: "Usable, human takeover, metrics" (15) | Met | M5 rows; keyboard takeover, saved views, live activity |
| E6 | Safety: "PII masking, no false promises, opt-out" (10) | Partly | M6 rows; voice vendors (S2) and timeline payloads (M6b) |
| E7 | Engineering: "Deployment, docs, tests" (15) | Met | Vercel (Singapore functions), Neon; README, ARCHITECTURE, docs/; 1,086 vitest tests in 47 files pass offline; 48 Python test functions in `voice-agent/tests` |
| E8 | Bonus: "Any bonus feature, working live" (+30) | Met in code; live not checked here | X1 to X3 |
| E9 | Walkthrough: "a role-play explaining a wrong reschedule to the Dellivery ops head, your scoping trade-offs, and what you would measure in week 1" | Met (prepared) | [docs/walkthrough-prep.md](walkthrough-prep.md) |

## Client brief (`client_brief.md`)

| # | Requirement (quoted) | Status | Where | Check |
|---|---|---|---|---|
| B1 | "Reach every NDR customer within 30 minutes of the failed attempt, on chat, in their language." | Partly | Poller starts chats only for NDRs under 30 minutes old (`ENABLE_POLLING`, tick at most once a minute); opening per reason; language follows the customer's first reply when the NDR has none. Not shown on the console: NDR-to-first-message time. The GitHub schedule is best-effort and can run late. | `src/lib/tms/poller.ts`; `.github/workflows/tick.yml` |
| B2 | "Fix what can be fixed: a new delivery slot, a corrected address, paying online instead of cash." | Met | M3c | Judge mode |
| B3 | "Write the outcome into the TMS so the courier app shows it on the next run." | Met | M4a | Timeline shows the TMS call and the read-back of the shipment |
| B4 | "Let the desk see everything and take over any conversation." | Met | M5 | `/ops` |
| B5 | "[The sandbox] is slow and sometimes fails. Do not break it, and never double-book a re-attempt" | Met | M2 | `tests/tms.chaos.test.ts` |
| B6 | "Legal: no customer phone numbers or addresses in third-party AI logs." | Met for chat; partly overall | See S2 | — |
| B7 | "Customers who say STOP must not be messaged again." | Met | M6d | — |
| B8 | "Nobody can promise refunds, discounts or free delivery." | Met | M6c ("free" is in the guard, with harmless uses like "feel free" allowed) | `tests/agent.guard.test.ts` |
| B9 | "Re-attempts: today to 3 days ahead, no Sundays, slots morning, afternoon, evening." | Met, stricter | `src/lib/agent/time.ts`: no Sunday, today..+3, and today's slot stops being offered 90 minutes before it ends (`SLOT_LEAD_MIN`) | `tests/agent.asap-abuse-slots.test.ts` "slots that are almost over are not offered" |
| B10 | "RTO rate on pilot brands down from 31% to below 24%. Re-attempt success above 70%. Median time to resolve under 2 hours." | Partly / not met | Median (and p90) time to resolve: met, on `/ops/metrics`. RTO rate: partly (we count RTOs we confirmed, not the brand's overall RTO). **Re-attempt success: not met**, it needs the next delivery scan per AWB, which the sandbox does not send | `/ops/metrics`; week-1 plan in walkthrough-prep |

## Kick-off call (`kickoff_transcript.md`)

| # | Requirement (quoted) | Status | Where |
|---|---|---|---|
| K1 | "you poll it, it's paginated, fifty per page. There's a webhook too but honestly it drops events sometimes, so poll anyway." | Met | Polling is the source of truth (P1, P2) |
| K2 | "Rate limit is thirty a minute per key" | Met | M2b |
| K3 | "It returns 500s sometimes, yes. Retry. But careful with the write calls." | Met | M2a, H4 |
| K4 | "If you send an Idempotency-Key header we dedupe on our side." | Met | M2d; and the key is global per tenant on the sandbox, so ours encodes the AWB and action (`docs/tms-findings.md` #1) |
| K5 | "Half of them in the north reply in Hinglish, Roman script. Tamil Nadu customers mostly reply in Tamil. Older customers in UP and Bihar write in Hindi script." | Met, with a gap | M3b; A3 |
| K6 | "Some are abusive. My team is told to just end politely." | Met | M3f (mild frustration is heard once before a close; severe abuse closes at once) |
| K7 | ""I never ordered this." ... If they insist, we mark RTO. Don't fight." | Met | One gentle check, then RTO (`startRto`); "my brother ordered it, keep it" is acceptance |
| K8 | "we need the house number, a landmark and the pincode ... There's a pincode endpoint. Use it before writing the address." | Met | M3c, X2 |
| K9 | "COD not ready: we can switch them to prepaid. The TMS sends the payment link. Do not ... offer discounts." | Met | `prepaidFlow`; link passed on only if `https://` |
| K10 | "One reminder. Then it comes to my team. We don't spam." | Met | M3e |
| K11 | "If someone says STOP, we call the opt-out endpoint and we never message them again." | Met | M6d |
| K12 | "I want to know what it costs per rescued shipment. If it's more than ten rupees I need a story for finance." | Partly | Chat: met (₹0.11 to ₹0.30 per rescue, live). Voice calls' speech-to-text, text-to-speech and LiveKit minutes are not in the figure |
| K13 | "my team opens a screen, sees every conversation, can jump in, and I see how many we rescued" | Met | M5 |
| K14 | "please don't send customer numbers to ChatGPT or whatever" | Met | M6a |

## Our own product rules (locked)

| # | Rule | Status | Where |
|---|---|---|---|
| S1 | AI disclosure; "are you a bot?" answered honestly | Partly | Calls: the greeting says it is an automated assistant and the call is transcribed (`openingLine` in `src/lib/voice/lines.ts`). Chat: "are you a bot?" is answered honestly (`T.botAnswer`; `tests/agent.guard.test.ts` "never claims to be human and discloses automation when asked"), but the chat opening ("This is Dellivery.") does not say it is automated until asked |
| S2 | No PII to third-party AI | Partly | Chat and all LLM calls: masked. Voice: Deepgram STT hears the caller and Sarvam TTS speaks read-backs (addresses, the customer's first name in the greeting) unmasked; no vendor retention opt-out is configured in `voice-agent/ndr_voice/providers.py`. Mitigation options: provider data-retention settings, or a chat hand-over for address read-backs |
| S3 | No write without a fresh yes to the read-back, no write on a hedge or hesitation | Met | `execute()` in `engine.ts` (`write_blocked_hedge`, `write_blocked_needs_readback`) |
| S4 | Exactly one TMS write per conversation; a later change goes to the desk | Met | `writeDone` + `change_after_write` hand-off |
| S5 | No blame on courier or customer, no "won't happen again" | Met | Template wording; promise guard |
| A1 | Spoken input: "why are you calling?", ASAP / "kitni jaldi", excuses vs complaints, mild insults (founder's 25 Dec calls) | Met | `tests/agent.kartik-calls.test.ts`, `tests/agent.asap-abuse-slots.test.ts`, persona review 182/182 runs (`npm run persona`) |
| A2 | Voice: one utterance per turn, no digit dates or AWB read out, barge-in, a listening window after the last line | Met | `src/lib/voice/agent-api.ts`, `speakable.ts`, `phrasebook.ts`, `voice-agent/ndr_voice/controller.py`; `tests/voice.spoken.test.ts`, `voice-agent/tests/test_controller.py` |
| A3 | Roman-script Tamil gets Tamil replies to the end | Partly | Messy set offline: 3 of 3 hidden Roman-Tamil chats and dev MSY095 end with an English line (right action, wrong language) |
