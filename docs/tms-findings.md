# What we learned about the TMS sandbox

The TMS docs are one page: endpoints, a 30 requests per minute limit, "the service is flaky; retry 5xx", and "writes accept an Idempotency-Key header". We created our own free sandbox tenant (`POST /v1/sandbox/tenants`, the documented test flow) on 24 Dec 2026 and probed the real responses and error behaviour. Each finding below says what we saw and how the client handles it. The in-memory replica in `src/mock-tms/server.ts`, which every test runs against, reproduces these behaviours.

## Traps that cause double bookings

| # | Finding | How the client handles it |
|---|---|---|
| 1 | **The `Idempotency-Key` is global per tenant.** Sending a key already used on another AWB, or on another write path, replays the old response instead of doing the new write. | The key is `"ndr-" + sha256(tenant \| awb \| action \| canonical payload)`, so it can never collide across shipments or actions (`src/lib/tms/idempotency.ts`). Test: `tms.chaos.test.ts` "reusing nothing across AWBs". |
| 2 | **A second re-attempt with a new key is booked again.** The shipment gets a second `REATTEMPT_SCHEDULED` event: the "same shipment twice in the courier's run" from the kick-off call. The TMS does not stop it. | Before any POST, the write ledger claims the write; a partial unique index allows one non-failed re-attempt per shipment across all instances. A different second re-attempt is refused locally and goes to the desk (`src/lib/tms/ledger.ts`, `db/migrations/002_tms.sql`). |
| 3 | **A confirmed RTO does not block a later re-attempt.** The TMS accepts a re-attempt after `RTO_CONFIRMED`. | The ledger refuses every write for a shipment after a succeeded RTO or opt-out. |
| 4 | **Reworded free text would be a new action.** A key that included the courier note would change when the note changes. | The canonical payload drops free-text fields (`note` on re-attempts, `reason` on RTO) and an empty landmark, and sorts keys, so the same business action always gets the same key. |
| 5 | **Replays are marked.** A replayed write answers with header `idempotent-replay: true`. | Recorded as `replayed` on the timeline, so the desk can see a retry was deduped by the TMS. |

## Reads

| # | Finding | How the client handles it |
|---|---|---|
| 6 | `GET /v1/ndr` returns `{data, page, per_page, total, next_page}`; `per_page` is capped at 50; `next_page` is null at the end; `status=open\|closed` filters; `?awb=` returns one shipment's NDR. | `iterateNdr` and the poller follow `next_page` and never assume a page size; a `next_page` pointing back stops the walk. `getNdrByAwb` sends no status filter so it finds open and closed NDRs. The poller dedupes by `ndr_id` because pages shift as items close. |
| 7 | `GET /v1/shipments/{awb}` returns status (`NDR`, `REATTEMPT_SCHEDULED`, `RTO_CONFIRMED`), `payment_mode` (`COD`, `PREPAID_PENDING`), `address`, `next_attempt {date, slot}` or null, `opted_out`, a `timeline` of events, and `payment_link` once one exists. Unknown AWB: 404 `NOT_FOUND`. | This is the read-back used to settle ambiguous writes (`src/lib/tms/verify.ts`): `next_attempt` matches, the address line and pincode match, the payment mode starts with `PREPAID`, status is `RTO_CONFIRMED`, or `opted_out` is true. It checks state fields, not event names, so it does not depend on event names we could not confirm (see the last section). |
| 8 | `GET /v1/pincodes/{p}` returns `{pincode, valid, serviceable}`. A 5-digit pincode is `valid: false`; `999999` is valid but not serviceable. | Every pincode is checked before the address read-back. Invalid: ask for the pincode again. Not serviceable: ask for another pincode or offer a return. If the check itself fails, the read-back goes ahead and the write's own validation decides. The pincode is masked in timeline paths. |

## Writes and their errors

| # | Finding | How the client handles it |
|---|---|---|
| 9 | Validation errors are 422 with `{error: {code}}`: `SUNDAY`, `BAD_DATE` (outside today to today+3 in IST), `BAD_SLOT`, `BAD_PINCODE` (not 6 digits), `NOT_SERVICEABLE`, `BAD_MODE` (only `prepaid` is accepted). | 4xx is permanent: never retried, the ledger row is marked failed (which frees the re-attempt slot for a corrected request), and the engine turns the code into a new question: a date error re-offers valid days, a pincode error asks for another pincode. |
| 10 | **Today is bookable even late in the evening.** `BAD_DATE` only checks the calendar day in IST. | We are stricter: a slot that has already ended today (morning 12:00, afternoon 16:00, evening 20:00 IST) is not offered, because a courier cannot deliver in the past. |
| 11 | After an opt-out, every write answers 409 `OPTED_OUT`. | An opt-out that gets 409 `OPTED_OUT` counts as success (the goal state already holds, for example our earlier attempt landed but its response was lost). Any other write that gets it goes to the desk. |
| 12 | A bad key answers 401 `UNAUTHORIZED`. | Surfaced to the grader hook as 401 `tms_unauthorized`; never retried. |
| 13 | Writes return the shipment; the payment-mode switch returns it with a `payment_link`. | The link is passed to the customer only if it is an `https://` URL. |

## Limits and flakiness

| # | Finding | How the client handles it |
|---|---|---|
| 14 | **Rate limit is a fixed window of about 60 s**, answering 429 `RATE_LIMITED` with `Retry-After` in seconds. | Our limiter is a sliding 60 s log, so it stays under the limit whatever the TMS window's alignment, at 25 per minute by default (headroom for graders using the same key). It lives in Postgres so all serverless instances share it. A 429 blocks the key until `Retry-After` for every instance, then the same request is resent. |
| 15 | **About 7% of requests fail with a random 500** in our probing. | Up to 8 attempts per call with exponential backoff and full jitter, inside a deadline. For writes, a 500 is treated as "may have landed": read back first, then resend with the same key. |
| 16 | The brief says the graders' TMS sometimes loses the response to a write that succeeded. We did not see this on the sandbox ourselves. | Reproduced in the replica as a 500, a dropped connection or a hang after the write is applied. Handled by the read-back rule above; if the TMS stays unreachable past the deadline, the ledger row stays `unknown` and `/api/cron/tick` finishes it with the same key. Tested with 20% lost responses over 200 shipments. |

## Sandbox helpers

| # | Finding | How we use it |
|---|---|---|
| 17 | `POST /v1/sandbox/ndr {reason_code, language, customer_name}` creates a fresh NDR (AWB prefix `DLVSB`) and answers 201. | Judge mode creates one per simulated customer on our live tenant. Each call carries a random idempotency key so its retries cannot create two. |
| 18 | `POST /v1/sandbox/tenants {name}` creates a tenant with its own copy of the 2,000 NDR events, its own AWB and NDR id prefixes and fresh attempt times. | With `TMS_API_KEY` unset, the app provisions its live tenant once and stores the key encrypted. |
| 19 | `POST /v1/webhooks {url}` registers a URL for `ndr.created` events. Karan said the webhook drops events. | Polling is the source of truth. We built a signed receiver, but it is not registered yet. |
| 20 | **Every NDR made with `POST /v1/sandbox/ndr` has the same customer phone (the first sample customer's), whatever name is given.** The 2,000 seeded NDRs all have different numbers. | STOP is stored per phone, so on 26 Dec one tester's STOP silenced every later test chat. That shared number is now treated as nobody (`personHash` in `src/lib/crypto.ts`, `TMS_SHARED_TEST_PHONES`): STOP closes that order for good and no other. Real numbers are unchanged: STOP covers all of a person's orders, permanently. Test: `tests/service.shared-phone.test.ts`. |

## Not confirmed

- The timeline event names for an address update and an RTO. We saw `DELIVERY_FAILED`, `REATTEMPT_SCHEDULED` (detail like `2026-12-25 evening: note`), `PAYMENT_LINK_SENT` and `CUSTOMER_OPTED_OUT`. The replica uses `ADDRESS_UPDATED` and `RTO_CONFIRMED` as a guess; nothing in the client depends on these names.
- Whether the TMS schedules a re-attempt by itself after an address update. We write only the address (this matches the sample data's gold outcomes) and listed it as a week-1 question in the discovery note.
