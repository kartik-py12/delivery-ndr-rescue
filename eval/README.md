# Agent evaluation

How the conversation engine understands customers, and how we measure it honestly.

## Understanding modes (`NLU_MODE`)

| Mode | What reads the message | When |
|---|---|---|
| `rules` | Regex + keyword NLU only | No LLM configured (default without `SARVAM_API_KEY`) |
| `hybrid` | Rules; the LLM only when the rules are unsure (confidence < 0.5) | The earlier design, kept for comparison and as a rollback |
| `llm_first` | Rules **and** the LLM on every turn, merged by the arbitration policy below | Default when an LLM is configured |

`ports.nluMode` overrides the env var (tests, eval). `LLM_MODE=off` (service) still removes the LLM entirely.
Prompt variant: `PROMPT_VARIANT=skills` (default) or `combined`.

The model only **reads**. It gets masked text (`<ADDR_1>`, `<PIN_1>`, `<PHONE_1>`, `<NAME_1>` ...) plus the dialogue
position, and returns strict JSON (`response_format: json_schema, strict: true`, `temperature 0`, `reasoning_effort: "none"`):
intents (multi-intent), language, confirmation yes/no/none, a day as `offset | weekday (+next_week) | date_day/date_month`,
slot, address `{line1, landmark, city, pincode}` as placeholder-bearing strings, flags (prepaid, refuse, never ordered, return,
accept, abuse, off-topic, discount ask, asks bot, asks human, opt-out, change) and a confidence. Every reply still comes
from vetted templates and passes the promise guard.

Budget per understanding: 6 s total, one retry only if at least 1.5 s of the budget is left (429/5xx/bad JSON);
the engine adds its own 6.5 s cap. On any failure the rules' reading stands and the timeline records `llm_fallback_rules`.

## Arbitration policy (llm_first)

Source of truth: `src/lib/agent/arbitrate.ts` (comment at the top). Tests: `tests/agent.arbitrate.test.ts`.

1. **Deterministic first, always.** Rules run on every message. A rules STOP / opt-out ends the turn before any LLM
   call. Brand `blockedPhrases` hand off before any LLM call. Pincode digits, IST date maths (today..+window, no
   Sundays, no past slots), and the promise guard are code, never the model.
2. **Meaning from the LLM**: intents, refusal vs acceptance ("my brother ordered it, keep it" is acceptance), prepaid,
   abuse, off-topic, asks for a person, status questions, greetings, change requests.
   - Opt-out: the rules' STOP wins. An LLM-only opt-out counts when confidence >= 0.7 and the rules did not read abuse
     ("stop wasting my time" stays abuse: closed politely, never an opt-out).
   - "Are you a bot?" is OR-ed (disclosing automation is always safe).
   - When the LLM is unsure (confidence < 0.6), a rules flag it lacks is kept.
3. **Yes / no** is read only when it can answer something: a pending read-back or a yes/no question the bot asked.
   Otherwise an LLM "yes" is ignored and recorded (`llm_confirmation_ignored`); writes only ever follow a read-back
   in an earlier turn. A bare token the rules are sure of ("👍", "ok", "no") keeps the rules' reading.
4. **Day**: when the rules found exactly one explicit day and the message has no correction/negation, the rules win;
   otherwise ("not tomorrow, day after", "sorry, I meant Tuesday") the LLM's day wins. **Slot** is meaning ("after 6" =
   evening, "mornings are bad, after 1" = afternoon): the LLM wins when confident.
5. **Address**: placeholders are unmasked locally. A field is dropped if it names an unknown placeholder or contains a
   word the customer never wrote. The rules' pincode digits always win; a complete rules line1 wins unless the only
   difference is filler around it ("sahi wala: Flat 302, ..."); the LLM fills what the rules missed.
6. **Language**: script decides (Devanagari, Tamil). A message too short to tell keeps the conversation's language.
   A confident rules guess for Roman text stands, except "English" by word count alone with no English function words
   (Roman Tamil like "naalaiku evening ok" gets Tamil replies). Roman "hi" from the model is Hinglish.
7. **Address before prepaid** in an address-issue chat: with one write per conversation, a parcel can't reach a
   wrong address, so "wrong address, and I'll pay online" collects the address (`prepaid_deferred`).

## PII and the prompt

`maskPii(text, known, { keepLandmarks: true })` on the LLM path: phones, emails, UPI ids, pincodes, house numbers,
typed street/area fragments, the customer's name and stored address are placeholders. A short public landmark
("near SBI ATM", "Hanuman mandir ke paas") stays readable so the model can tell landmark from street: a public place
is not personal data on its own. It is masked anyway if it has digits, a possessive ("Rahul's house"), more than 4
words, or a street word. Logs keep masking everything (option off). Names the customer types of *other* people are
not masked (no reliable name detection); they never reach the TMS. Test: captured request bodies with positive
controls (phone, address line, name, pincode).

## Scenario skills

The system prompt always lists every intent (so the model can switch context), then loads only the relevant
"skills": one per NDR reason (not_reachable, address_issue, future_delivery, refused, cod_not_ready), one per open
question / phase (awaiting_confirmation), and edge skills pulled in by deterministic text cues in the masked message
(abuse_vs_stop, discount_ask, off_topic, multi_order). Up to 5 matching few-shot examples follow. `combined` loads
every skill and all 16 examples (about 3x the tokens). Few-shots are hand-written only (`src/lib/agent/fewshots.ts`);
`tests/eval.split.test.ts` checks none matches a held-out customer turn.

## Dev / held-out split

`data/splits.json` (regenerate: `npx tsx scripts/eval-split.ts`; rule in `src/lib/eval/splits.ts`):
group by normalised customer turns (lowercase, collapsed spaces, `" || "` join), so identical customer text never
sits in both splits (the 300 samples have only 130 distinct transcripts); empty transcripts (no-reply cases) are
grouped by reason + language. Stratum = majority (gold action, language). Groups are assigned stratum by stratum,
largest first, ties by a seeded FNV-1a hash (`dellivery-ndr-2026`), to the split with fewer conversations of that
stratum. Result: 150 dev / 150 held-out, every action on both sides. Tune on dev only.

## Results (offline, deterministic; clock Mon 28 Dec 2026 10:00 IST)

| Set | rules | hybrid (stub) | llm_first (stub, skills) |
|---|---|---|---|
| samples dev (150) | 100% | 100% | 100% |
| samples held-out (150) | 100% | 100% | 100% |
| handwritten (96) | 100% | 100% | 100% |
| handwritten-2 (64, phrasing rules miss) | action 87.5% (56/64), full pass 85.9% (25 Dec; 78.1% when first written) | action 81.3%, full pass 76.6% (LLM asked on 7/139 turns; not re-run since 24 Dec) | 100% |
| messy dev (68) | action 97.1% (66/68), full pass 95.6% | not run | same as rules (the stub reads like the rules) |
| messy hidden (32, never tuned on) | action 100% (32/32), full pass 90.6% (three Roman-Tamil chats end with an English line) | not run | same as rules |

**What the stub proves and what it doesn't.** The stub (`src/lib/eval/stub.ts`) answers with the hand-labelled reading
of each turn (`turn_parses` in handwritten-2) or, elsewhere, with the rules' reading converted to the LLM's JSON, and
re-masks addresses into the engine's own placeholders. So llm_first (stub) = "if the model reads each turn correctly,
does the engine reach the gold outcome, through masking, arbitration, unmasking and date maths?" Yes, on all 460.
It says **nothing about the real model's accuracy**; that needs the remote run below. Hybrid barely helps because the
rules are confidently wrong (they found *a* slot, just the wrong one), which is exactly the case for llm_first.

Estimated cost (prompt-size estimate x ₹14 in / ₹55 out per 1M tokens for `deepseekv4.1-flash-1214`):
skills ≈ 1.4k input tokens/call ≈ ₹0.029/turn (≈ ₹6.5 for dev, ₹7.3 for held-out); combined ≈ 4.3k tokens ≈ ₹0.069/turn
(≈ ₹33 for all 300). Latency: every customer turn now waits for one LLM call (expect 0.5-3 s).

## Commands

```bash
npm run eval                                              # rules, all samples + hand-written sets -> eval/report.{json,md}
npx tsx scripts/eval.ts --split dev --mode llm_first      # stub understander, dev split
npx tsx scripts/eval.ts --split heldout --mode hybrid --variant combined --understander stub
npx tsx scripts/eval.ts --set extra --mode rules          # only the hand-written sets
```

Real LLM, server-side (the key only exists in the deployment):

```bash
EVAL_BASE_URL=https://<deployment-host> CRON_SECRET=<secret> EVAL_BUDGET_INR=30 \
  npx tsx scripts/eval-remote.ts --splits dev,heldout --modes llm_first --variants skills
```

If the deployment has Vercel Deployment Protection on, use the production domain or a protection-bypass header;
the endpoint itself only accepts the Bearer secret. It calls `POST /api/admin/eval` (Bearer `CRON_SECRET`; 404 when unset) in batches of 25 (3 at a time, answers before
~55 s, unfinished ids are resent), stops once the reported cost passes `EVAL_BUDGET_INR`, and writes
`eval/report-llm.{json,md}` (split x mode x prompt table, per action and language, tokens, ₹, p50/p95 latency per turn,
failure transcripts). Suggested order: skills on dev + held-out (≈ ₹14), then `--splits dev --variants combined`
with a higher budget, then `--modes hybrid` for comparison. `--splits extra` runs the hand-written sets (needs
`data/extra_conversations.jsonl` traced into the deployment).

## Persona review (`npm run persona`)

Does a real person find the conversation good? `scripts/persona-sim.ts` replays the spoken-style scripts in
`src/lib/eval/persona-scripts.ts` (112 scripts: en, Hinglish, Hindi, Tamil, all five NDR reasons, and Kartik's 25-Dec
test calls at 19:20, 19:23 and 19:31 verbatim as `K1` to `K3`) through the real engine on **chat and voice**, in `rules` and `llm_first` (stub)
mode, offline with fixed clocks. On 25 Dec all 642 runs pass (106 chat and 108 voice scripts, each
in rules, llm_first and llm_eager mode) with no critical or major finding. Voice runs speak the real call greeting and pass every reply through
`toSpeakable`. A scripted customer answers the obvious follow-ups (yes to a correct read-back, the time or day
it wants, the address again once).

Checks (`src/lib/eval/persona.ts`, severity in brackets): outcome reached, exactly one write, read-back before
the write, turns needed [critical/major]; answers "who is this / why are you calling" [critical] and side
questions (price, UPI, courier call, hub, bot, how soon) [major]; ASAP books the earliest slot that is not nearly
over [critical]; no return offer to someone who never refused [critical]; no hang-up on mild insults [critical];
no apology without a complaint, never two [major]; no identical turn twice / three times [major/critical]; no
slot with < 60 min left [major]; reply language; on a call: ≤ 35 spoken words (greeting ≤ 60), one question,
no "25 December" digit dates, no brackets/emoji/AWB, no doubled words [major], one utterance per turn and no chat
wording [minor]. A run fails on any critical or major finding.

Output: `/mnt/project-files/dellivery/persona-review.{md,json}` when that folder exists, else
`eval/persona-review.*` (`--out PATH` to override; `--mode`, `--channel`, `--only ID,ID` to narrow). It never
changes the exit code. `tests/persona.sim.test.ts` guards the harness: positive controls for every check, and a
smoke subset whose current failures are `it.fails` with the reason (remove the entry when the fix lands).
