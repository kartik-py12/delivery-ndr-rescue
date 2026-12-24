# AI walkthrough preparation

The walkthrough asks about three things: a role-play explaining a wrong reschedule to the Dellivery ops head, the scoping trade-offs, and what to measure in week 1 of a real rollout. Notes for each, plus the three-line summary for the submission form.

## (a) Role-play: explaining a wrong reschedule to Ritu

**The scenario (a rehearsal case, not a real incident).** A customer in Lucknow writes at 00:40 IST on Thursday 24 Dec: "kal shaam ko bhej do" ("send it tomorrow evening"). Just after midnight, people mean the day that is about to start, Thursday. The engine maps "kal" to the next calendar day and reads back "Friday, 25 Dec (kal), evening". The customer replies "haan" without reading the date, and we book Friday evening. The customer expected Thursday evening, is out on Friday, and the courier files a second NDR.

**What I would say to Ritu.**

1. **Own it, first sentence.** "Ritu, we booked AWB ending 4821 for the wrong day. That's our mistake, not the customer's and not the courier's. Here's what happened, what it cost, and what we've changed."
2. **What happened, in plain words.** "The customer wrote 'kal shaam' at 12:40 at night. People mean the coming day when they say 'kal' after midnight; our agent took it literally as the next calendar day. It did read back 'Friday, 25 Dec, evening' and the customer said yes, but a read-back the customer skims is not a real check, and I designed that hour badly."
3. **Customer impact.** "The courier arrived Friday instead of Thursday. The customer wasn't home, so it's a second NDR. If it turns into an RTO it costs the brand ₹150 to 200, and the customer's trust in the message is gone. The desk has already called them, and the shipment is rebooked for the day they want."
4. **How the timeline proves it.** I open the shipment's timeline in the console with her: the masked inbound message and its time (00:40 IST), the decision record (`understood` with day offset 1, `slot_proposed` with date 2026-12-25), `confirmation_requested`, the read-back message we sent, the customer's "haan", `write_requested`, the single `tms_call` POST to `/reattempt` with its idempotency key and HTTP 200, and `tms_write` succeeded. "Everything we did is on this screen, with times. It shows one booking, not two, and it shows exactly which reading was wrong."
5. **Why we did not just rebook it automatically.** "Our system deliberately refuses a second re-attempt for a shipment that already has one, because a second re-attempt is how a courier gets the same parcel twice. So the change went to Fatima's desk, which is the right path, and the desk amended it with Karan's team."
6. **The fix and the regression test.** "Between midnight and 5 AM IST, 'kal' and 'tomorrow' are ambiguous, so the agent now asks 'Thursday 24 or Friday 25?' instead of guessing. The read-back leads with the weekday and date in the customer's language, not just 'kal'. Before the fix goes live we add a test that fails today: a conversation at 00:40 IST saying 'kal shaam' must ask which day, in all four languages, and must never write before the customer picks one. It joins the 549 tests that run before every deploy, so this exact mistake cannot come back."
7. **What changes going forward.** "We now report 'changes requested after a booking' per day as a wrong-booking signal on the metrics page, we review every one of them for the first two weeks, and Fatima's team gets a one-line note on the conversation whenever a booking was made between midnight and 5 AM so they can spot-check."

**Principles to hold in the role-play:** say "we" got it wrong, give the number and the cost before she asks, show evidence instead of reassurance, separate the fix (code and test) from the process change, and do not blame the customer for saying yes.

## (b) Scoping trade-offs

| Trade-off | What we chose | Why, and what it costs |
|---|---|---|
| Channel | WhatsApp-style web chat behind one service call | The WhatsApp Business API needs Meta verification and per-brand template approval, longer than a 5-day placement. The adapter is the only thing that changes later. |
| Reply generation | Vetted templates in 4 languages, never model text | Brands bill Dellivery for promises; templates plus a promise guard make "no refunds or discounts" provable. Less natural variety. |
| Understanding | LLM on masked text every turn, rules as guardrails | Rules are 100% on the samples but confidently wrong on unseen phrasing. Each turn costs about ₹0.03 and 0.5 to 3 s; if the model fails, the rules carry on. |
| Safety of writes | Read-back and yes before any write; one write per conversation | Slower by one message, but a wrong write is far more expensive than an extra turn, and a second write is how double bookings happen. Later changes go to the desk. |
| Address fixes | Write only the address, no extra re-attempt | Matches the gold outcomes. Whether the TMS reschedules after an address update is a question for Dellivery, not a guess to make in code. |
| Calendar | Stricter than the TMS: no slot that has already ended today | The TMS accepts this morning's slot at 9 PM. We would rather offer tomorrow than book something undeliverable. |
| Infrastructure | Postgres for state, rate limiter and write ledger; no Redis or queue | One service to run; a row lock per TMS request is cheap at 25 a minute. |
| Rate budget | 25 per minute of the TMS's 30 | Leaves headroom for other users of the same key (the graders read with it). |
| Intake | Polling is the source of truth; only NDRs under 30 minutes old start a chat | The webhook drops events. Messaging stale NDRs at scale would spam customers whose parcel is already back. |
| Voice | Browser call (LiveKit) instead of a phone call | No telephony number, KYC or per-minute cost for a pilot. Cold start of 10 to 20 s on the free plan; needs a deploy from Kartik's account. |
| Brand control | DIY rules that can only tighten guardrails | Brands get tone, actions, slots and wording without a code change; nobody can switch off STOP, masking or the promise guard. |
| Evaluation | Offline deterministic eval on 300 + 160 conversations, real-model run server-side | Fast regression gate with no key on the laptop. The offline stub run proves the plumbing, not the model, and we say so. |
| Not built | Payments, refunds, order changes, proving who ordered | Out of scope by the brief or owned by other systems. |

## (c) What to measure in week 1

Targets marked "brief" come from Ritu's success criteria; the rest are proposals to agree with her on day 1.

| Metric | Definition | Week-1 target |
|---|---|---|
| Time to first contact | NDR filed to first message sent | 95% within 30 minutes (brief) |
| Reply rate | Customers who reply at least once / contacted | Above 50% (the desk reaches about 35% today) |
| Rescued % | Re-attempt, address fix or prepaid switch written / contacted | Baseline in week 1; agree a target with Ritu for week 2 |
| Re-attempt success | Rescued shipments delivered on the next attempt (needs the TMS delivery event per AWB) | Above 70% (brief) |
| RTO rate on pilot brands | RTOs / NDRs | Trending from 31% toward below 24% by week 4 (brief) |
| Median time to resolve | First message to final state | Under 2 hours (brief) |
| Duplicate re-attempts | Shipments with more than one `REATTEMPT_SCHEDULED` caused by us | Zero, checked daily against the TMS timeline |
| Wrong-booking signal | Changes requested after a booking, plus desk corrections | Under 1% of bookings, every case reviewed |
| Promise guard | Replies blocked by the guard (should be none, since templates are vetted) | Zero sent; any block is investigated |
| Opt-out rate | STOP / contacted | Watch; investigate if above 3% |
| Hand-off rate and desk load | Conversations handed to the desk / contacted, and desk minutes per hand-off | Under 30%, with reasons broken down |
| LLM health | Fallbacks to rules / turns, p95 latency | Fallbacks under 2%, p95 under 3 s |
| Language quality | Native-speaker review of 50 chats per language | No reply in the wrong language; tone issues fixed in templates |
| Cost per rescued shipment | LLM + messaging cost / rescued | Under ₹10 (Ritu's finance line); web chat is LLM-only, so expect under ₹1 before WhatsApp fees |

## (d) Three-line summary for the submission form

```
NDR Rescue messages every failed cash-on-delivery customer on a WhatsApp-style chat in English, Hindi, Hinglish or Tamil, fixes the cause (new slot, address with pincode check, prepaid, or return) and writes it to the TMS exactly once.
Next.js on Vercel with Postgres: rules plus an LLM on masked text read each reply, replies are vetted templates, every change is read back before an idempotent write verified by read-back; the ops console has live queue, takeover and cost per rescue.
Next: WhatsApp Business API, re-attempt success from delivery scans, and tuning on live pilot chats.
```

Character count: 587 including the two line breaks (lines of 235, 250 and 100 characters). The limit is 600.
