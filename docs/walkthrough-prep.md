# AI walkthrough preparation

The walkthrough asks about three things: a role-play explaining a wrong reschedule to the Dellivery ops head, the scoping trade-offs, and what to measure in week 1 of a real rollout. Notes for each, the safety rules to quote, and the three-line summary for the form. Every mechanism named here is in the code today unless it is marked **proposed**.

## (a) Role-play: a wrong reschedule, explained to Ritu

### How the system prevents a wrong reschedule

Each layer below would have to fail for a wrong booking to reach a courier.

| Layer | What it does | Where |
|---|---|---|
| Read-back | Before any write the agent repeats the exact change: weekday, date and slot (or the full address with pincode) in the customer's language, and asks for a yes. | `propose()` in `src/lib/agent/engine.ts`; `T.confirmReattempt`, `T.confirmAddress` |
| Fresh yes | The write itself refuses unless the agent's **previous** message was the read-back of exactly this change. A yes to something said two turns ago reads the change back again. | `execute()`, `readBackLive`, decision `write_blocked_needs_readback` |
| No muddled yes | A yes that comes with "wait", "hold on", "I was talking to someone", "ruko", "ek minute", "रुको", "இருங்க" never writes; nor does a hedge ("let me think", "sochta hu", a bare "hmm"); nor a one- or two-word reply that only the model reads as yes. | `HESITATION` and `write_blocked_hedge` in `engine.ts`; `src/lib/agent/arbitrate.ts` |
| Calendar in code | Today to +3 days, no Sundays, no slot within 90 minutes of its end. The model names a day; code turns it into a date. | `src/lib/agent/time.ts` (`SLOT_LEAD_MIN`) |
| One write | Exactly one TMS write per conversation. A change after that goes to the desk, never as a second write. | `writeDone`, hand-off `change_after_write` |
| Idempotency | The `Idempotency-Key` is `ndr-` + sha256(tenant, AWB, action, payload); a retry after a lost response reads the shipment back first and resends with the same key; a partial unique index allows one live re-attempt per shipment. | `src/lib/tms/idempotency.ts`, `ledger.ts`, `verify.ts`, `db/migrations/002_tms.sql` |

### How it recovers when one gets through anyway

1. **The customer says so.** "No, I meant Thursday" after the booking is a change after a write: the agent says a person will sort it out and hands the conversation to the desk with reason `change_after_write`. It never books a second re-attempt, because a second re-attempt is exactly how a courier gets the same parcel twice. (Right after the booking, "what time?", "repeat that" or "please speak in Hindi" just repeat the booking; only a real change goes to the desk.)
2. **The desk takes over.** The conversation shows in the "Needs a human" view. An agent opens it, presses `t` (the bot goes silent), talks to the customer, and presses `h` to hand back.
3. **The booking is corrected in the TMS by Dellivery.** The sandbox has no endpoint to cancel or move a booked re-attempt, so the console deliberately cannot write a second one; the desk amends it in the TMS. **Proposed for week 1:** agree with Karan an amend call that replaces the booking under the same idempotency rules, and give the desk a button for it.
4. **The timeline is the evidence.** For any AWB the console shows, with times: the masked inbound messages, the decisions (`understood`, `slot_proposed`, `confirmation_requested`, `write_requested`), the read-back text, the single `tms_call` with its `Idempotency-Key` and HTTP status, any verification read, and `tms_write` succeeded.
5. **The mistake becomes a test.** The exact conversation is replayed as a regression test in chat and voice, in rules and model mode, before the fix ships (see the real case below).

### The real case: our own test call, 25 Dec, 20:33 IST

This happened in the founder's own test call, not with a customer. It is the best rehearsal we have because it is true.

- **What happened.** The agent read back a re-attempt. The caller answered "Okay. Wait. Wait... I was talking with someone else. Continue, please." Another turn came in between, so the read-back was two turns old; the model read the muddled "okay" as a yes, and the booking was written. The caller never gave a clear yes to the read-back. In his words afterwards: it never asked for his approval.
- **Root cause.** The rule "read back, then yes" was enforced by the flow that led to `execute()`, not by `execute()` itself; one path reached it with a stale read-back and a hesitant yes.
- **Fix (`eda7c23`).** `execute()` now checks the rule itself: the previous agent message must be the read-back of this exact change, and the yes must carry no hesitation word. Otherwise it reads the change back again. A clear yes right after a read-back still books in one turn.
- **Tests.** `tests/agent.kartik-calls.test.ts` "Kartik's 20:33 call: no write without a fresh read-back and a clear yes" replays the call on chat and voice, with the model's live readings and with rules alone, asserts no write, then that a clear yes to the repeated read-back books exactly once; a further test asserts a yes right after a read-back still books at once.

### What I would say to Ritu (if it had been a customer)

1. **Own it, first sentence.** "Ritu, we booked AWB ending 4821 without a clear yes from the customer. That's our mistake, not the customer's and not the courier's. Here's what happened, what it cost, and what we've changed."
2. **Plain words.** "We read the slot back, the customer started to answer, then said 'wait, I was talking to someone else, continue'. Our agent took that as a yes. A muddled answer is not a confirmation, and our code let it through on one path."
3. **Impact, before she asks.** "One shipment, booked for a slot the customer may not want. If they're out, it's a second NDR, and if that becomes an RTO it costs the brand ₹150 to 200. The desk has already called the customer and the booking is corrected in the TMS."
4. **Show, don't reassure.** Open the shipment's timeline together: the read-back two turns earlier, the hesitant message, the one `tms_call` with its key and 200. "It shows one booking, not two, and exactly which message we misread."
5. **Why it wasn't auto-rebooked.** "The system refuses a second re-attempt for a shipment on purpose; a second booking is how couriers get penalised. So the change went to Fatima's desk, which is the right path."
6. **The fix and the test.** "The write now checks the rule itself: no booking unless the customer's yes answers the read-back we sent just before it, and never with 'wait' or 'hold on' in it. This exact conversation is now a test, on chat and on voice, that runs on every change, so this one cannot come back."
7. **Going forward.** "For the first two weeks we review every change requested after a booking, and I'll add it to the metrics page as a wrong-booking signal (**proposed**: today it shows as a `change_after_write` hand-off reason, not as its own number)."

**Principles:** say "we", give the number and the cost first, show the timeline instead of reassurance, separate the code fix from the process change, never blame the customer for a hesitant yes.

### A second scenario to be ready for: "kal" just after midnight (known gap, not fixed)

A customer writes "kal shaam ko bhej do" at 00:40 IST. People mean the day that is starting; the engine maps "kal" to the next calendar day. The read-back names the weekday and date ("Friday, 25 Dec, evening"), which is the only guard today. **Proposed fix:** between 00:00 and 05:00 IST, "kal" and "tomorrow" ask "Thursday 24 or Friday 25?" instead of guessing, with a test at 00:40 in all four languages that must ask and must not write.

## (b) Scoping trade-offs

| Trade-off | What we chose | Why, and what it costs |
|---|---|---|
| Channel | WhatsApp-style web chat behind one service call, plus a browser voice call for non-repliers | The WhatsApp Business API needs Meta verification and per-brand template approval, longer than a 5-day placement; the adapter is the only thing that changes later. The call rings in the browser: no number, KYC or per-minute telephony cost. |
| Reply generation | Vetted templates in 4 languages; the model may reword them, under checks | Brands bill Dellivery for promises. The rewording must keep every number, date, link and question and pass the promise guard, or the template goes out. About ₹0.03 more per chat; a per-brand "Guided" switch sends templates as written. |
| Understanding | LLM on masked text every turn, rules as guardrails | Rules are 100% on the samples but confidently wrong on unseen phrasing. Each turn costs about ₹0.03 and 0.5 to 3 s; if the model fails, the rules carry on. |
| Voice brain | The voice worker has no LLM; every turn runs the chat engine | One set of rules, guards and tests; a spoken yes and a typed yes are the same event. Cost: spoken input exposed gaps the typed sets never had (why are you calling, ASAP, excuses, mild insults), now fixed in the shared engine, and a spoken-wording layer was needed. |
| Safety of writes | Read-back and a fresh yes before any write; one write per conversation | One extra message, but a wrong write is far more expensive than an extra turn, and a second write is how double bookings happen. Later changes go to the desk. |
| Address fixes | Write only the address, no extra re-attempt | Matches the gold outcomes. Whether the TMS reschedules after an address update is a question for Dellivery, not a guess to make in code. |
| Calendar | Stricter than the TMS: no slot within 90 minutes of its end | The TMS accepts this morning's slot at 9 PM. We would rather offer tomorrow than book something undeliverable. |
| Infrastructure | Postgres for state, rate limiter and write ledger; no Redis or queue | One service to run; a row lock per TMS request is cheap at 25 a minute. |
| Rate budget | 25 per minute of the TMS's 30 | Leaves headroom for other users of the same key (the graders read with it). |
| Intake | Polling is the source of truth; only NDRs under 30 minutes old start a chat | The webhook drops events. Messaging stale NDRs at scale would spam customers whose parcel is already back. |
| Brand control | DIY rules that can only tighten guardrails | Brands get tone, actions, slots and wording without a code change; nobody can switch off STOP, masking or the promise guard. |
| Evaluation | Offline deterministic evals (300 pack, 160 hand-written, 100 messy with a hidden split) plus a persona simulator; real-model runs server-side | Fast regression gate with no key on the laptop. The stub runs prove the plumbing, not the model, and we say so. |

**What we chose not to build, and why.**

- **Refunds, discounts, free delivery:** never offered, by design; brands bill Dellivery for them.
- **Payments:** the TMS sends the prepaid link; we never touch money.
- **Order changes or cancellation, proving who ordered:** not an NDR fix; "my brother ordered it" gets one gentle check, then we respect the refusal.
- **Hub pickup:** not offered by the TMS; the agent says so honestly instead of handing off.
- **Amending a booked re-attempt from the console:** no TMS endpoint for it; a second write would double-book. Week-1 ask to Karan.
- **Phone-network calls:** browser calls only, for the pilot.
- **Native-speaker sign-off of Hindi and Tamil copy:** not done in 5 days; Tamil call lines still use the chat wording. First thing to do with Fatima's team.
- **Webhook registration:** the receiver exists, but polling carries intake because the webhook drops events.

## (c) What to measure in week 1

Targets marked "brief" are Ritu's success criteria; the rest are proposals to agree with her on day 1. "Console" says whether `/ops/metrics` shows it today.

| Metric | Definition | Week-1 target | Console |
|---|---|---|---|
| Time to first contact | NDR filed (`attempted_at`) to first message sent | 95% within 30 minutes (brief) | Not yet: the poller starts only NDRs under 30 minutes old, but the delay itself isn't charted. Add it first. |
| Reply rate | Customers who reply at least once / contacted | Above 50% (the desk reaches about 35% today) | Yes: contacted and replied |
| Rescued % | Re-attempt, address fix or prepaid switch written / contacted | Baseline in week 1; target agreed for week 2 | Yes, with breakdowns by reason, language and brand |
| Re-attempt success | Rescued shipments delivered on the next attempt | Above 70% (brief) | No: needs the TMS delivery event per AWB; the sandbox has none |
| RTO rate on pilot brands | RTOs / NDRs | Trending from 31% toward below 24% by week 4 (brief) | Partly: RTOs we confirmed, not the brand's full RTO count |
| Median time to resolve | First message to final state | Under 2 hours (brief) | Yes: median, p90 and buckets |
| Auto-resolved | Resolved with no desk message or takeover / contacted | Watch; most rescues should need no person | Yes |
| Hand-off rate and desk load | Handed to a person / contacted, with reasons | Under 30% | Yes (count); reasons are a queue filter |
| Duplicate re-attempts | Shipments with more than one successful re-attempt write | Zero, checked daily against the TMS timeline too | Yes: "Double re-attempts", must read 0 |
| Write health | 5xx, 429s, lost responses, ambiguous writes verified by read, retries with the same key | No write left unknown for more than 10 minutes | Yes: TMS reliability card |
| Wrong-booking signal | Changes requested after a booking, plus desk corrections | Under 1% of bookings, every case reviewed | Not as a number yet: shows as hand-off reason `change_after_write` |
| Blocked writes | `write_blocked_needs_readback` and `write_blocked_hedge` per day | Watch the trend; each is a booking we refused to guess | Timeline only; add a count |
| Promise guard | Replies blocked by the guard | Zero sent; any block is investigated | Timeline only |
| Opt-out rate | STOP / contacted | Investigate above 3% | Yes |
| Voice | Calls offered, answered, rescued on a call; call length; echo drops | Baseline; rescues on calls counted separately | Partly: calls counted as a channel; per-call figures are in the timeline |
| LLM health | Fallbacks to rules / turns, p95 latency | Fallbacks under 2%, p95 under 3 s | Not yet: recorded per turn (`llm_fallback_rules`, `llm_usage.latency_ms`), not charted |
| Language quality | Native-speaker review of 50 chats per language | No reply in the wrong language | Manual |
| Cost per rescued shipment | Model + messaging (+ voice minutes) / rescued | Under ₹10 (Ritu's line); chat runs ₹0.11 to ₹0.30 today | Yes for model and messaging; voice speech and LiveKit minutes are not included yet |

## (d) Safety rules to quote

The full list is in [ARCHITECTURE.md, "Safety rules (locked)"](../ARCHITECTURE.md#safety-rules-locked). In one breath: we say we're automated when asked (and in every call greeting); we never promise refunds, discounts or free delivery; we never blame the courier or the customer; nothing is written without a read-back and a fresh, clear yes, and only once; STOP wins over everything; the model never sees a phone number, name, address or pincode; the calendar is code; and a person can take over any conversation at any time. Two honest caveats: on a call, the speech vendors hear and speak unmasked words, and the chat opening does not say it is automated until asked.

## (e) Three-line summary for the submission form

About 60 words, 420 of the 600 characters allowed:

```
Messages or calls each customer whose COD delivery failed, in English, Hindi, Hinglish or Tamil, and fixes it: new slot, checked address, prepaid or return.
Next.js + Postgres + LiveKit: an LLM reads masked text, code decides; every change is read back, confirmed, then written to the TMS exactly once; desk console with takeover and ₹/rescue.
Next: WhatsApp Business API, delivery-scan metrics, native-speaker review.
```
