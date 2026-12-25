# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Sample conversations, split all (300)

- Conversations: 300
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `all`
- LLM: 0 calls (0 failed) over 499 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹15.3612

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

## Hand-written set "handwritten" (96)

- Conversations: 96
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `handwritten`
- LLM: 0 calls (0 failed) over 197 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹6.0644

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

## Hand-written set "handwritten-2" (64)

- Conversations: 64
- Action accuracy: **84.4%**
- Reply-language accuracy: 98.3%
- Guard violations: 0
- Full pass (action + language + guard): 82.8%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `handwritten-2`
- LLM: 0 calls (0 failed) over 139 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹4.2790

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 50 | 43 (86.0%) | 42 |
| prepaid | 4 | 3 (75.0%) | 3 |
| address_update | 2 | 2 (100.0%) | 2 |
| rto | 5 | 4 (80.0%) | 4 |
| opt_out | 2 | 1 (50.0%) | 1 |
| close_politely | 1 | 1 (100.0%) | 1 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 39 | 32 (82.1%) | 32 |
| hinglish | 13 | 12 (92.3%) | 12 |
| ta | 6 | 6 (100.0%) | 5 |
| hi | 6 | 4 (66.7%) | 4 |

### Failures (11)

#### EXT201 (reattempt, en)

- action: writes=[] expected +2 evening
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Plum (AWB ending 0201) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: I'll be home only after 6 the day after
BOT : Sure, Wednesday, 30 Dec (day after tomorrow). What time suits you: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM)?
CUST: yes
BOT : Sorry, I didn't quite get that. The earliest we can come is Wednesday, 30 Dec (day after tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me another day.
```

#### EXT202 (reattempt, en)

- action: writes=[{"type":"reattempt","date":"2026-12-29","slot":"morning","dayOffset":1}] expected +1 evening
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Snitch (AWB ending 0202) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: I get back from work around 5, so anytime after that tomorrow
BOT : Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: Yes
BOT : Done! ✅ Your Kurta is scheduled for delivery on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Please keep ₹549 ready for cash on delivery.
```

#### EXT203 (reattempt, hinglish)

- action: writes=[{"type":"reattempt","date":"2026-12-29","slot":"morning","dayOffset":1}] expected +1 evening
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0203) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: kal office se lautke 7 baje tak ghar pahunch jaunga
BOT : Confirm kar lein: delivery Tuesday, 29 Dec (kal), subah (12 baje tak) mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.
CUST: haan
BOT : Ho gaya! ✅ Aapka Kurta Tuesday, 29 Dec (kal), subah (12 baje tak) mein deliver hoga. Please ₹549 cash ready rakhiye.
```

#### EXT204 (reattempt, en)

- action: writes=[{"type":"reattempt","date":"2026-12-30","slot":"afternoon","dayOffset":2}] expected +2 morning
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Mamaearth (AWB ending 0204) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: Wednesday works, but only before lunch
BOT : Just to confirm: we'll deliver on Wednesday, 30 Dec (day after tomorrow), afternoon (12–4 PM). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: yes please
BOT : Done! ✅ Your Kurta is scheduled for delivery on Wednesday, 30 Dec (day after tomorrow), afternoon (12–4 PM). Please keep ₹549 ready for cash on delivery.
```

#### EXT205 (reattempt, en)

- action: writes=[{"type":"reattempt","date":"2026-12-29","slot":"morning","dayOffset":1}] expected +1 afternoon
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Sugar Cosmetics (AWB ending 0205) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: I work nights so mornings are bad. Tomorrow after 1 would be best
BOT : Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: correct
BOT : Done! ✅ Your Kurta is scheduled for delivery on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Please keep ₹549 ready for cash on delivery.
```

#### EXT209 (reattempt, ta)

- action: ok
- language: reply in en, expected ta: Just to confirm: we'll deliver on Monday, 28 Dec (today), evening (4–8 PM). Shal
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Plum (AWB ending 0209) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: inniki saayangalam vandhaal ok
BOT : Just to confirm: we'll deliver on Monday, 28 Dec (today), evening (4–8 PM). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: aama
BOT : முடிந்தது! ✅ உங்கள் Kurta 28 டிசம்பர், திங்கள் (இன்று), மாலை (4–8 மணி) டெலிவரி செய்யப்படும். தயவுசெய்து ₹549 பணத்தைத் தயாராக வைத்திருங்கள்.
```

#### EXT213 (reattempt, hi)

- action: writes=[] expected +2 morning
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier noted that you'd like your Kurta from Sugar Cosmetics (AWB ending 0213) delivered later. Which day and time suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: 30 को सुबह 10 बजे भेज दीजिए
BOT : ठीक है, सुबह (12 बजे तक) में। किस दिन आएँ? सोमवार, 28 दिसंबर से गुरुवार, 31 दिसंबर के बीच कोई भी दिन।
CUST: जी हाँ
BOT : माफ़ कीजिए, हम ठीक से समझ नहीं पाए। सबसे जल्दी हम सोमवार, 28 दिसंबर (आज) को सुबह (12 बजे तक) आ सकते हैं। क्या यह बुक कर दें? पुष्टि के लिए "हाँ" लिखें, या कोई और दिन बताइए।
```

#### EXT215 (reattempt, hi)

- action: writes=[] expected +2 afternoon
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Lenskart Lite (AWB ending 0215) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: परसों 12 से 4 के बीच
BOT : ठीक है, बुधवार, 30 दिसंबर (परसों)। किस समय आएँ: सुबह (12 बजे तक), दोपहर (12–4 बजे) या शाम (4–8 बजे)?
CUST: ठीक है
BOT : माफ़ कीजिए, हम ठीक से समझ नहीं पाए। सबसे जल्दी हम बुधवार, 30 दिसंबर (परसों) को सुबह (12 बजे तक) आ सकते हैं। क्या यह बुक कर दें? पुष्टि के लिए "हाँ" लिखें, या कोई और दिन बताइए।
```

#### EXT221 (prepaid, en)

- action: writes=[]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Sugar Cosmetics (AWB ending 0221). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: i dont hav cash, snd paymnt lnk
BOT : No problem, you can pay cash on delivery.
BOT : Which day and time would suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
CUST: yes
BOT : The earliest we can come is Monday, 28 Dec (today), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me another day.
```

#### EXT243 (rto, en)

- action: writes=[]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0243) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: I'm sorry but I've changed my mind about this order, please don't send it
BOT : Which day and time would suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
CUST: yes, return it
BOT : Understood. If you change your mind, we can still deliver it on a day that suits you. Otherwise, shall we return it to Wakefit? Reply Yes to return it, or tell me a day for delivery.
```

#### EXT262 (opt_out, en)

- action: optOuts=0 phase=awaiting_confirmation extra=1
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from The Souled Store (AWB ending 0262) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: please don't bother me with these texts anymore
BOT : Sorry, I didn't quite get that. Which day and time would suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
```

## Messy set, dev (68)

- Conversations: 68
- Action accuracy: **97.1%**
- Reply-language accuracy: 98.4%
- Guard violations: 0
- Full pass (action + language + guard): 95.6%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `messy_dev`
- LLM: 0 calls (0 failed) over 161 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹4.9562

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
BOT : Done! ✅ Your Kurta is scheduled for delivery on Monday, 28 Dec (today), morning (till 12 noon). Please keep ₹549 ready for cash on delivery.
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
- language: reply in en, expected ta: Just to confirm, your new address is:
No 8, Kamarajar Salai, T Nagar
Landmark: P
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from boAt (AWB ending 0095). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: en address: No 8, Kamarajar Salai, T Nagar, Pondy Bazaar pakkathula, 600017
BOT : Just to confirm, your new address is: / No 8, Kamarajar Salai, T Nagar / Landmark: Pondy Bazaar / Chennai – 600017 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: aama correct
BOT : முடிந்தது! ✅ உங்கள் முகவரி புதுப்பிக்கப்பட்டது. புதிய முகவரிக்கு அடுத்த டெலிவரியை எங்கள் குழு ஏற்பாடு செய்யும்.
```

## Messy set, hidden (32)

- Conversations: 32
- Action accuracy: **100.0%**
- Reply-language accuracy: 90.6%
- Guard violations: 0
- Full pass (action + language + guard): 90.6%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `messy_hidden`
- LLM: 0 calls (0 failed) over 76 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹2.3396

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
- language: reply in en, expected ta: Of course, take your time. Nothing changes until you say yes. Just reply here on
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Wakefit (AWB ending 0100). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: online la pay panren
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: hmm
BOT : Of course, take your time. Nothing changes until you say yes. Just reply here once you've decided.
```


### Messy set, dev (68): slices

- Full pass 65/68, action ok 66/68, full pass + apology heuristic 55/68
- Wrote when no write was allowed: **0**; missed a write: 0; wrong write: 1
- Apology (keyword heuristic, first reply after the complaint): 13/23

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
