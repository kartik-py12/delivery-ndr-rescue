# Discovery note: Dellivery NDR Rescue pilot

_FDE placement, 5 days. Sources: client brief (Ritu Malhotra), kick-off call (Ritu, Karan, Fatima), TMS sandbox docs, 2,000 NDR events, 300 sample conversations._

## 1. Users and what each needs

| User | Today | What they need from the pilot |
|---|---|---|
| **COD customer** whose delivery failed | Gets a call from an unknown number, often after the parcel is already marked for return | One short chat in their own language (English, Hindi, Hinglish, Tamil) that fixes the problem in 2 to 3 messages |
| **NDR desk agent** (40 people, Gurugram, lead: Fatima) | Calls customers from a spreadsheet, reaches ~35% | A queue of only the cases the bot could not close, with the full chat and timeline, and a one-click takeover |
| **Ops head** (Ritu) | No live view; learns about RTO after the fact | Live rescued %, RTO rate, time to resolve, and ₹ cost per rescued shipment (finance threshold: ₹10) |
| **TMS team** (Karan) | Legacy TMS: 30 req/min/key, random 500s, webhook drops events | A client that never overloads the TMS and never double-books a re-attempt |
| **Brands** (2,000 D2C) | Pay ₹150 to 200 per RTO | No promises in their name (refunds, discounts, free delivery), their own tone |

## 2. Today's process (as described)
1. Courier fails the attempt and marks an NDR in the TMS (reason + remark).
2. NDR lands in a spreadsheet; desk agents call in order. Most calls happen after the courier has already queued the return.
3. The agent updates the TMS by hand, if they reach the customer.

**Where it breaks:** latency (hours, not minutes), reach (35%), no language match, manual write-back errors (a vendor's retried reschedule put one shipment twice in a courier run), no audit trail.

## 3. What the data says (2,000 NDR events, all COD)
| Reason | Share | Fix the bot can offer | TMS write |
|---|---|---|---|
| CUSTOMER_NOT_REACHABLE | 38% | New slot | `reattempt` |
| ADDRESS_ISSUE (pincode mismatch, house no. missing, ...) | 23% | Corrected address + landmark + checked pincode | `address` |
| FUTURE_DELIVERY_REQUESTED | 14% | Slot within today..+3 days, no Sundays | `reattempt` |
| CUSTOMER_REFUSED | 13% | One gentle check, then return if they insist | `rto` |
| COD_NOT_READY | 12% | Switch to prepaid (TMS sends the link) | `payment-mode` |

Sample conversations: 94 English, 88 Hinglish, 69 Hindi (Devanagari), 49 Tamil. About 20% are edge cases: no reply, STOP, abuse, off-topic, discount/refund demands, and wrong 5-digit pincodes that the customer corrects. Half of NDRs have no `preferred_language`, so the language must be detected from the customer's reply.

## 4. Success metrics
**Pilot targets (from the brief, 4 weeks):** RTO rate on pilot brands 31% → **below 24%**; re-attempt success **above 70%**; median time to resolve **under 2 h**.

**What the system measures from day 1** (all on the ops console):
- **Time to first contact** (target: 95% within 30 min of the NDR).
- **Contact rate** (customer replied) and **resolution rate** (structured outcome written to TMS).
- **Rescued %** = shipments with a reattempt, address fix or prepaid switch ÷ contacted.
- **Median time to resolve** (first message → confirmed write-back).
- **Re-attempt success** (needs the next delivery scan from the TMS; tracked per AWB once available).
- **Write-back health:** retries, 429s, ambiguous writes verified, and **zero duplicate reschedules**.
- **₹ cost per rescued shipment** (LLM tokens + messaging), against Ritu's ₹10 line.
- **Hand-off rate** to the desk, and **opt-out rate**.

## 5. Scope
**In scope (pilot):** NDR intake by polling (primary) plus webhook (bonus, deduped); a WhatsApp-style web chat channel; an agent for all 5 reasons in 4 languages that confirms every change before writing; pincode serviceability check before any address write; one reminder, then hand to the desk; STOP opt-out with the TMS opt-out call; idempotent TMS write-back with a per-shipment timeline; ops console (live list, filters, conversation, takeover, metrics, brand config); PII masking; eval harness on the 300 conversations.

**Not in scope (and why):**
- **Real WhatsApp Business API:** needs Meta template approval per brand; the channel is an adapter, so it plugs in later.
- **Payments:** the TMS sends the prepaid link; we never touch money.
- **Refunds, discounts, free delivery:** never offered, by design (brands bill Dellivery for them).
- **Changing the order (items, quantity), or cancelling for prepaid orders:** not an NDR fix.
- **Courier routing / slot capacity:** owned by the TMS; we only request a slot.
- **Proving who placed an order** ("my brother ordered it"): we offer one re-check, then respect the refusal.

## 6. Risks and how the build handles them
| Risk | Mitigation |
|---|---|
| **Double re-attempt** (courier penalty) when the TMS loses the response to a write that succeeded | Deterministic `Idempotency-Key` per (shipment, action, payload); local write ledger; on any ambiguous failure, re-read the shipment before retrying; chaos test with lost responses |
| TMS 429s / 500s / slow | Shared sliding-window rate limiter (25 of the 30/min/key, across instances), exponential backoff with jitter, honours `Retry-After`, deadlines per call |
| Webhook drops events | Poll the paginated NDR feed as the source of truth; webhook only speeds it up; dedupe by `ndr_id` |
| Wrong action from a misread message (e.g. "stop wasting my time" read as STOP) | Every change is read back and needs a "yes"; abuse vs opt-out rules tested; eval harness on 300 conversations gates changes |
| PII in third-party AI logs (legal) | STOP and brand-blocked phrases are caught by rules before any LLM call; the LLM only ever sees masked text (names, phones, addresses, pincodes replaced by placeholders) and returns structured meaning, never reply text; message previews in logs are masked |
| False promises (refund/discount) | Replies come from vetted templates, never free LLM text; an output guard blocks promise phrases |
| Messaging someone who said STOP | Opt-out stored by hashed phone, checked before any new conversation starts, and sent to the TMS; the opted-out conversation never replies again |
| Wrong language / script | Per-message language detection (Devanagari, Tamil script, Romanised Hindi markers) |
| Over-automation angers customers | Abuse → polite close + hand-off; any human takeover pauses the bot instantly |

## 7. Week-1 questions for Dellivery
1. Does the TMS auto-schedule a re-attempt after an address update, or should we request one?
2. Which brands want which tone and which actions (e.g. some may not allow prepaid switch)?
3. What counts as "re-attempt success" in the TMS (event name), so we can measure it per AWB?
4. Desk working hours, so hand-offs outside them are queued, not dropped.
