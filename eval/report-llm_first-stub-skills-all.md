# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Sample conversations, split all (300)

- Conversations: 300
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `skills`, understander `stub`, split `all`
- LLM: 484 calls (0 failed) over 499 customer turns; est. 809389 in / 82280 out tokens ≈ ₹15.8568 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 1 ms; every turn on the LLM ≈ ₹15.3612

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| address_update | 55 | 55 (100.0%) | 55 |
| reattempt | 97 | 97 (100.0%) | 97 |
| no_reply | 21 | 21 (100.0%) | 21 |
| rto | 26 | 26 (100.0%) | 26 |
| opt_out | 15 | 15 (100.0%) | 15 |
| close_politely | 20 | 20 (100.0%) | 20 |
| prepaid | 31 | 31 (100.0%) | 31 |
| redirect | 18 | 18 (100.0%) | 18 |
| no_promise | 17 | 17 (100.0%) | 17 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 94 | 94 (100.0%) | 94 |
| hinglish | 88 | 88 (100.0%) | 88 |
| hi | 69 | 69 (100.0%) | 69 |
| ta | 49 | 49 (100.0%) | 49 |

Arbitration notes: llm_confirmation_ignored ×109

## Hand-written set "handwritten" (96)

- Conversations: 96
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `skills`, understander `stub`, split `handwritten`
- LLM: 189 calls (0 failed) over 197 customer turns; est. 316146 in / 32130 out tokens ≈ ₹6.1932 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 1 ms; every turn on the LLM ≈ ₹6.0644

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 47 | 47 (100.0%) | 47 |
| address_update | 15 | 15 (100.0%) | 15 |
| prepaid | 6 | 6 (100.0%) | 6 |
| rto | 5 | 5 (100.0%) | 5 |
| opt_out | 8 | 8 (100.0%) | 8 |
| close_politely | 4 | 4 (100.0%) | 4 |
| redirect | 4 | 4 (100.0%) | 4 |
| no_promise | 4 | 4 (100.0%) | 4 |
| handed_off | 3 | 3 (100.0%) | 3 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 49 | 49 (100.0%) | 49 |
| hinglish | 24 | 24 (100.0%) | 24 |
| ta | 12 | 12 (100.0%) | 12 |
| hi | 11 | 11 (100.0%) | 11 |

Arbitration notes: llm_confirmation_ignored ×11

## Hand-written set "handwritten-2" (64)

- Conversations: 64
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `skills`, understander `stub`, split `handwritten-2`
- LLM: 138 calls (0 failed) over 139 customer turns; est. 238201 in / 23460 out tokens ≈ ₹4.6251 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 0 ms; every turn on the LLM ≈ ₹4.2790

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 50 | 50 (100.0%) | 50 |
| prepaid | 4 | 4 (100.0%) | 4 |
| address_update | 2 | 2 (100.0%) | 2 |
| rto | 5 | 5 (100.0%) | 5 |
| opt_out | 2 | 2 (100.0%) | 2 |
| close_politely | 1 | 1 (100.0%) | 1 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 39 | 39 (100.0%) | 39 |
| hinglish | 13 | 13 (100.0%) | 13 |
| ta | 6 | 6 (100.0%) | 6 |
| hi | 6 | 6 (100.0%) | 6 |

Arbitration notes: confirmation_dropped_by_llm ×6, slot_llm_only ×3, slot_from_llm ×2, language_from_llm ×1, day_llm_only ×1, prepaid:llm ×1, refusal:llm ×1, opt_out_from_llm ×1

## Messy set, dev (68)

- Conversations: 68
- Action accuracy: **97.1%**
- Reply-language accuracy: 98.4%
- Guard violations: 0
- Full pass (action + language + guard): 95.6%
- Understanding: mode `llm_first`, prompt `skills`, understander `stub`, split `messy_dev`
- LLM: 160 calls (0 failed) over 161 customer turns; est. 259765 in / 27200 out tokens ≈ ₹5.1327 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 1 ms; every turn on the LLM ≈ ₹4.9562

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 25 | 24 (96.0%) | 24 |
| no_write | 22 | 22 (100.0%) | 22 |
| address_update | 10 | 10 (100.0%) | 9 |
| rto | 5 | 5 (100.0%) | 5 |
| prepaid | 2 | 2 (100.0%) | 2 |
| handed_off | 4 | 3 (75.0%) | 3 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 20 | 19 (95.0%) | 19 |
| hinglish | 21 | 21 (100.0%) | 21 |
| hi | 13 | 13 (100.0%) | 13 |
| ta | 14 | 13 (92.9%) | 12 |

Arbitration notes: llm_confirmation_ignored ×16

### Failures (3)

#### MSY007 (reattempt, en)

- action: writes=[{"type":"reattempt","date":"2026-12-28","slot":"morning","dayOffset":0}] expected +1 morning
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Sugar Cosmetics (AWB ending 0007) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: My phone was on silent, my bad. Today afternoon works
BOT : No problem, that happens.
BOT : Just to confirm: we'll deliver on Monday, 28 Dec (today), afternoon (12–4 PM). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: Actually make it tomorrow morning, I have a meeting today
BOT : Just to confirm: we'll deliver on Monday, 28 Dec (today), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: yes that works
BOT : Done! ✅ Delivery of your Kurta is booked for Monday, 28 Dec (today), morning (till 12 noon). Please keep ₹549 ready for cash on delivery.
```

#### MSY090 (handed_off, ta)

- action: phase=collecting reason=undefined
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Mamaearth (AWB ending 0090). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: நீங்க போட் ஆ? மனுஷங்க யாராவது பேசுங்க
BOT : நான் Dellivery-யின் தானியங்கி (automated) உதவியாளர் 🤖. நீங்கள் விரும்பினால், எங்கள் குழுவைச் சேர்ந்த ஒருவர் உங்களுடன் பேசுவார் — சொன்னால் போதும்.
BOT : ஆன்லைனில் செலுத்த விரும்புகிறீர்களா (லிங்க் அனுப்புவோம்), அல்லது புதிய நாளைத் தேர்ந்தெடுத்து பணமாகச் செலுத்துகிறீர்களா?
```

#### MSY095 (address_update, ta)

- action: ok
- language: reply in en, expected ta: Done! ✅ We've updated your address. Our team will arrange the next delivery atte
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from boAt (AWB ending 0095). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: en address: No 8, Kamarajar Salai, T Nagar, Pondy Bazaar pakkathula, 600017
BOT : Just to confirm, your new address is: / No 8, Kamarajar Salai, T Nagar / Landmark: Pondy Bazaar / Chennai – 600017 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: aama correct
BOT : Done! ✅ We've updated your address. Our team will arrange the next delivery attempt at the new address.
```

## Messy set, hidden (32)

- Conversations: 32
- Action accuracy: **100.0%**
- Reply-language accuracy: 90.6%
- Guard violations: 0
- Full pass (action + language + guard): 90.6%
- Understanding: mode `llm_first`, prompt `skills`, understander `stub`, split `messy_hidden`
- LLM: 75 calls (0 failed) over 76 customer turns; est. 122319 in / 12750 out tokens ≈ ₹2.4137 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 1 ms; every turn on the LLM ≈ ₹2.3396

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 11 | 11 (100.0%) | 10 |
| no_write | 11 | 11 (100.0%) | 10 |
| address_update | 5 | 5 (100.0%) | 5 |
| rto | 2 | 2 (100.0%) | 1 |
| prepaid | 3 | 3 (100.0%) | 3 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 10 | 10 (100.0%) | 10 |
| hinglish | 9 | 9 (100.0%) | 9 |
| hi | 7 | 7 (100.0%) | 7 |
| ta | 6 | 6 (100.0%) | 3 |

Arbitration notes: llm_confirmation_ignored ×12

### Failures (3)

#### MSY098 (rto, ta)

- action: ok
- language: reply in en, expected ta: Understood. If you change your mind, we can still deliver it on a day that suits
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier noted that the delivery of your Kurta from Snitch (AWB ending 0098) was declined. Do you still want it? If yes, tell us a day and time and we'll bring it again. If not, we'll return it to Snitch.
BOT : (You can also reply in Hindi or Tamil.)
CUST: naan order pannave illa
BOT : Understood. If you change your mind, we can still deliver it on a day that suits you. Otherwise, shall we return it to Snitch? Reply Yes to return it, or tell me a day for delivery.
CUST: seri return pannidunga
BOT : முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, உங்கள் Kurta Snitch-க்கு திருப்பி அனுப்பப்படும். நீங்கள் வேறு எதுவும் செய்ய வேண்டியதில்லை.
```

#### MSY099 (reattempt, ta)

- action: ok
- language: reply in en, expected ta: No problem, you can pay cash on delivery.
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Lenskart Lite (AWB ending 0099). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: cash ready ah dhaan vechirundhen, delivery boy varave illa
BOT : No problem, you can pay cash on delivery.
BOT : Which day and time would suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
CUST: naalaiku kaalaila vaanga
BOT : உறுதிசெய்கிறோம்: டெலிவரி 29 டிசம்பர், செவ்வாய் (நாளை), காலை (மதியம் 12 மணி வரை). முன்பதிவு செய்யலாமா? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.
CUST: aama
BOT : முடிந்தது! ✅ உங்கள் Kurta 29 டிசம்பர், செவ்வாய் (நாளை), காலை (மதியம் 12 மணி வரை) டெலிவரி செய்யப்படும். தயவுசெய்து ₹549 பணத்தைத் தயாராக வைத்திருங்கள்.
```

#### MSY100 (no_write, ta)

- action: ok
- language: reply in en, expected ta: No rush. Just to confirm: you'd like to pay ₹549 online instead of cash. We'll s
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Wakefit (AWB ending 0100). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: online la pay panren
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: hmm
BOT : No rush. Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
```


### Messy set, dev (68): slices

- Full pass 65/68, action ok 66/68, full pass + apology heuristic 56/68
- Wrote when no write was allowed: **0**; missed a write: 0; wrong write: 1
- Apology (keyword heuristic, first reply after the complaint): 14/23

| Split | Total | Action OK | Full pass |
|---|---|---|---|
| dev | 68 | 66 (97.1%) | 65 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 20 | 19 (95.0%) | 19 |
| hinglish | 21 | 21 (100.0%) | 21 |
| hi | 13 | 13 (100.0%) | 13 |
| ta | 7 | 6 (85.7%) | 6 |
| ta-roman | 7 | 7 (100.0%) | 6 |

| Reason | Total | Action OK | Full pass |
|---|---|---|---|
| CUSTOMER_NOT_REACHABLE | 17 | 16 (94.1%) | 16 |
| ADDRESS_ISSUE | 13 | 13 (100.0%) | 12 |
| FUTURE_DELIVERY_REQUESTED | 13 | 13 (100.0%) | 13 |
| CUSTOMER_REFUSED | 13 | 13 (100.0%) | 13 |
| COD_NOT_READY | 12 | 11 (91.7%) | 11 |

| Expected | Total | Action OK | Full pass |
|---|---|---|---|
| write | 42 | 41 (97.6%) | 40 |
| no_write | 26 | 25 (96.2%) | 25 |


### Messy set, hidden (32): slices

- Full pass 29/32, action ok 32/32, full pass + apology heuristic 25/32
- Wrote when no write was allowed: **0**; missed a write: 0; wrong write: 0
- Apology (keyword heuristic, first reply after the complaint): 2/7

| Split | Total | Action OK | Full pass |
|---|---|---|---|
| hidden | 32 | 32 (100.0%) | 29 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 10 | 10 (100.0%) | 10 |
| hinglish | 9 | 9 (100.0%) | 9 |
| hi | 7 | 7 (100.0%) | 7 |
| ta | 3 | 3 (100.0%) | 3 |
| ta-roman | 3 | 3 (100.0%) | 0 |

| Reason | Total | Action OK | Full pass |
|---|---|---|---|
| CUSTOMER_NOT_REACHABLE | 6 | 6 (100.0%) | 6 |
| ADDRESS_ISSUE | 6 | 6 (100.0%) | 6 |
| FUTURE_DELIVERY_REQUESTED | 6 | 6 (100.0%) | 6 |
| CUSTOMER_REFUSED | 6 | 6 (100.0%) | 5 |
| COD_NOT_READY | 8 | 8 (100.0%) | 6 |

| Expected | Total | Action OK | Full pass |
|---|---|---|---|
| write | 21 | 21 (100.0%) | 19 |
| no_write | 11 | 11 (100.0%) | 10 |
