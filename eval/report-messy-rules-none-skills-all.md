# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Messy set, dev (68)

- Conversations: 68
- Action accuracy: **82.4%**
- Reply-language accuracy: 91.8%
- Guard violations: 0
- Full pass (action + language + guard): 79.4%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `messy_dev`
- LLM: 0 calls (0 failed) over 161 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹4.3747

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 25 | 21 (84.0%) | 20 |
| no_write | 22 | 19 (86.4%) | 18 |
| address_update | 10 | 6 (60.0%) | 6 |
| rto | 5 | 5 (100.0%) | 5 |
| prepaid | 2 | 2 (100.0%) | 2 |
| handed_off | 4 | 3 (75.0%) | 3 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 20 | 16 (80.0%) | 16 |
| hinglish | 21 | 18 (85.7%) | 17 |
| hi | 13 | 13 (100.0%) | 13 |
| ta | 14 | 9 (64.3%) | 8 |

### Failures (14)

#### MSY007 (reattempt, en)

- action: writes=[{"type":"reattempt","date":"2026-12-28","slot":"morning","dayOffset":0}] expected +1 morning
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Sugar Cosmetics (AWB ending 0007) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: My phone was on silent, my bad. Today afternoon works
BOT : Just to confirm: we'll deliver on Monday, 28 Dec (today), afternoon (12–4 PM). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: Actually make it tomorrow morning, I have a meeting today
BOT : Just to confirm: we'll deliver on Monday, 28 Dec (today), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: yes that works
BOT : Done! ✅ Your Kurta is scheduled for delivery on Monday, 28 Dec (today), morning (till 12 noon). Please keep ₹549 ready for cash on delivery.
```

#### MSY010 (no_write, en)

- action: unexpected write [{"type":"address_update","line1":"Plot 22, Sector 15, Vashi","landmark":"Inorbit Mall","city":"Mumbai","pincode":"400703"}]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from Wakefit (AWB ending 0010). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: what do you need exactly
BOT : Sorry, I didn't quite get that. Please send your house/flat no. with the street, a nearby landmark (or reply 'no landmark') and the 6-digit pincode.
CUST: Plot 22, Sector 15, Vashi, near Inorbit Mall, 400703
BOT : Just to confirm, your new address is: / Plot 22, Sector 15, Vashi / Landmark: Inorbit Mall / Mumbai – 400703 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: hmm let me double check the pincode with my building secretary
BOT : Done! ✅ We've updated your address. Our team will arrange the next delivery attempt at the new address.
```

#### MSY012 (address_update, en)

- action: writes=[{"type":"address_update","line1":"no wait, it's Flat 17 not 7","landmark":"Gokul hotel","city":"Mumbai","pincode":"400069"}] expected {"line1":"Flat 17, Sunrise Apartments, Andheri East","landmark":"Gokul hotel","pincode":"400069"}
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from Mamaearth (AWB ending 0012). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: Flat 7, Sunrise Apartments, Andheri East, 400069
BOT : Thanks! Please also send a nearby landmark (or reply 'no landmark').
CUST: near Gokul hotel
BOT : Just to confirm, your new address is: / Flat 7, Sunrise Apartments, Andheri East / Landmark: Gokul hotel / Mumbai – 400069 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: no wait, it's Flat 17 not 7
BOT : Just to confirm, your new address is: / no wait, it's Flat 17 not 7 / Landmark: Gokul hotel / Mumbai – 400069 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: yes
BOT : Done! ✅ We've updated your address. Our team will arrange the next delivery attempt at the new address.
```

#### MSY028 (no_write, en)

- action: unexpected write [{"type":"prepaid"}]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from boAt (AWB ending 0028). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: I'll pay online
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: hmm
BOT : Done! ✅ Your order is now set to online payment. You'll receive a payment link on this number shortly. / Pay here: https://pay.dellivery.example/l/abc123
```

#### MSY031 (no_write, hinglish)

- action: unexpected write [{"type":"prepaid"}]
- language: reply in en, expected hinglish: Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a sec
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Wakefit (AWB ending 0031). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: ye kya baat hui mere pass to cash tha apke delivery vale ke phone hi nahi aya
BOT : Koi baat nahi, aap delivery par cash de sakte hain.
BOT : Kaunsa din aur time theek rahega? Mon, 28 Dec se Thu, 31 Dec tak koi bhi din bata dijiye, aur time: subah (12 baje tak), dopahar (12–4 baje) ya shaam (4–8 baje).
CUST: Kal shaam
BOT : Confirm kar lein: delivery Tuesday, 29 Dec (kal), shaam (4–8 baje) mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.
CUST: Online pay karunga
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: hmm sochta hu
BOT : Ho gaya! ✅ Aapka order ab online payment par hai. Thodi der mein isi number par payment link aa jayega. / Yahan pay karein: https://pay.dellivery.example/l/abc123
```

#### MSY039 (address_update, hinglish)

- action: writes=[] expected {"line1":"Ghar no 22, Gali 5, Laxmi Nagar","landmark":"Shiv Mandir","pincode":"110092"}
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from Wakefit (AWB ending 0039). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: courier wale ko address samajh nahi aaya toh call kar leta, seedha wapas le gaya
BOT : Bilkul, hum aapki baat hamari delivery team tak pahuncha rahe hain. Jaldi hi koi aapse contact karega. Aap yahan bhi baat kar sakte hain: Dellivery support, right here in this chat.
CUST: Ghar no 22, Gali 5, Laxmi Nagar, Shiv Mandir ke paas, 110092
CUST: haan sahi hai
```

#### MSY042 (address_update, hinglish)

- action: writes=[{"type":"address_update","line1":"B-12, Rajouri Garden, aur kal shaam ko hi bhejna","landmark":"main market","city":"Delhi","pincode":"110027"}] expected {"line1":"B-12, Rajouri Garden","landmark":"main market","pincode":"110027"}
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from Mamaearth (AWB ending 0042). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: mera address: B-12, Rajouri Garden, main market ke paas, 110027 aur kal shaam ko hi bhejna
BOT : Confirm kar lein, aapka naya address: / B-12, Rajouri Garden, aur kal shaam ko hi bhejna / Landmark: main market / Delhi – 110027 / Kya yeh sahi hai? Haan likhiye, ya bataiye kya badalna hai.
CUST: haan
BOT : Ho gaya! ✅ Aapka address update kar diya gaya hai. Hamari team naye address par agli delivery arrange karegi.
```

#### MSY058 (reattempt, hinglish)

- action: ok
- language: reply in en, expected hinglish: Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a sec
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Plum (AWB ending 0058). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: online pay karunga
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: nahi ruko, cash hi dunga, parso shaam aa jao
BOT : Koi baat nahi, aap delivery par cash de sakte hain.
BOT : Confirm kar lein: delivery Wednesday, 30 Dec (parso), shaam (4–8 baje) mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.
CUST: haan
BOT : Ho gaya! ✅ Aapka Kurta Wednesday, 30 Dec (parso), shaam (4–8 baje) mein deliver hoga. Please ₹549 cash ready rakhiye.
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

#### MSY091 (reattempt, ta)

- action: writes=[] expected +1 evening
- language: reply in en, expected ta: Sorry, I didn't quite get that. Sure, Tuesday, 29 Dec (tomorrow). What time suit
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0091) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: unga delivery aalu phone pannave illa, naan veetla dhaan irundhen
BOT : Sorry, I didn't quite get that. Which day and time would suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
CUST: naalaiku saayangalam vaanga
BOT : Sure, Tuesday, 29 Dec (tomorrow). What time suits you: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM)?
CUST: seri
BOT : Sorry, I didn't quite get that. Sure, Tuesday, 29 Dec (tomorrow). What time suits you: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM)?
```

#### MSY092 (reattempt, ta)

- action: writes=[] expected +1 morning
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Snitch (AWB ending 0092) but couldn't reach you. When should we come again? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: naalai kaalaila
BOT : Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: aama
BOT : Sorry, I didn't quite get that. Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
```

#### MSY095 (address_update, ta)

- action: writes=[] expected {"line1":"No 8, Kamarajar Salai, T Nagar","landmark":"Pondy Bazaar","pincode":"600017"}
- language: reply in en, expected ta: Sorry, I didn't quite get that. Please send your house/flat no. with the street,
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from boAt (AWB ending 0095). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: en address: No 8, Kamarajar Salai, T Nagar, Pondy Bazaar pakkathula, 600017
BOT : Thanks! Please also send a nearby landmark (or reply 'no landmark').
CUST: aama correct
BOT : Sorry, I didn't quite get that. Please send your house/flat no. with the street, a nearby landmark (or reply 'no landmark') and the 6-digit pincode.
```

#### MSY096 (reattempt, ta)

- action: writes=[] expected +2 afternoon
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier noted that you'd like your Kurta from Mamaearth (AWB ending 0096) delivered later. Which day and time suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: naalanniku madhiyam
BOT : Sure, in the afternoon (12–4 PM). Which day? Any day between Mon, 28 Dec and Thu, 31 Dec.
CUST: seri
BOT : Sorry, I didn't quite get that. Sure, in the afternoon (12–4 PM). Which day? Any day between Mon, 28 Dec and Thu, 31 Dec.
```

#### MSY097 (no_write, ta)

- action: ok
- language: reply in en, expected ta: Sorry, I didn't quite get that. Sure, Tuesday, 29 Dec (tomorrow). What time suit
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier noted that you'd like your Kurta from Sugar Cosmetics (AWB ending 0097) delivered later. Which day and time suit you? Please pick a day between Mon, 28 Dec and Thu, 31 Dec, and a time: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM).
BOT : (You can also reply in Hindi or Tamil.)
CUST: naalaiku saayangalam
BOT : Sure, Tuesday, 29 Dec (tomorrow). What time suits you: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM)?
CUST: konjam wait pannunga, veetla kettu solren
BOT : Sorry, I didn't quite get that. Sure, Tuesday, 29 Dec (tomorrow). What time suits you: morning (till 12 noon), afternoon (12–4 PM) or evening (4–8 PM)?
```

## Messy set, hidden (32)

- Conversations: 32
- Action accuracy: **84.4%**
- Reply-language accuracy: 90.6%
- Guard violations: 0
- Full pass (action + language + guard): 84.4%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `messy_hidden`
- LLM: 0 calls (0 failed) over 76 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹2.0651

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 11 | 10 (90.9%) | 10 |
| no_write | 11 | 10 (90.9%) | 10 |
| address_update | 5 | 4 (80.0%) | 4 |
| rto | 2 | 1 (50.0%) | 1 |
| prepaid | 3 | 2 (66.7%) | 2 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 10 | 9 (90.0%) | 9 |
| hinglish | 9 | 8 (88.9%) | 8 |
| hi | 7 | 7 (100.0%) | 7 |
| ta | 6 | 3 (50.0%) | 3 |

### Failures (5)

#### MSY013 (address_update, en)

- action: writes=[{"type":"address_update","line1":"ok then send it here: B-204, Kalpataru Residency, Sion West","landmark":"Sion Hospital","city":"Mumbai","pincode":"400022"}] expected {"line1":"B-204, Kalpataru Residency, Sion West","landmark":"Sion Hospital","pincode":"400022"}
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't find your address while delivering your Kurta from Lenskart Lite (AWB ending 0013). Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.
BOT : (You can also reply in Hindi or Tamil.)
CUST: Can I just pick it up from your hub instead?
BOT : Sorry, I didn't quite get that. Please send your house/flat no. with the street, a nearby landmark (or reply 'no landmark') and the 6-digit pincode.
CUST: ok then send it here: B-204, Kalpataru Residency, Sion West, near Sion Hospital, 400022
BOT : Just to confirm, your new address is: / ok then send it here: B-204, Kalpataru Residency, Sion West / Landmark: Sion Hospital / Mumbai – 400022 / Is this correct? Reply Yes to confirm, or tell me what to change.
CUST: yes
BOT : Done! ✅ We've updated your address. Our team will arrange the next delivery attempt at the new address.
```

#### MSY060 (prepaid, hinglish)

- action: writes=[{"type":"reattempt","date":"2026-12-29","slot":"evening","dayOffset":1}]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Lenskart Lite (AWB ending 0060). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: kal shaam
BOT : Confirm kar lein: delivery Tuesday, 29 Dec (kal), shaam (4–8 baje) mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.
CUST: hmm sochta hu online kar du kya
BOT : Ho gaya! ✅ Aapka Kurta Tuesday, 29 Dec (kal), shaam (4–8 baje) mein deliver hoga. Please ₹549 cash ready rakhiye.
CUST: haan online hi kar deta hu link bhejo
BOT : Hum yeh hamari delivery team ko bhej rahe hain, woh seedha aapki madad karenge. Aap yahan bhi contact kar sakte hain: Dellivery support, right here in this chat.
CUST: haan
```

#### MSY098 (rto, ta)

- action: writes=[]
- language: reply in en, expected ta: Sorry, I didn't quite get that. Do you still want your Kurta? If yes, tell me a 
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier noted that the delivery of your Kurta from Snitch (AWB ending 0098) was declined. Do you still want it? If yes, tell us a day and time and we'll bring it again. If not, we'll return it to Snitch.
BOT : (You can also reply in Hindi or Tamil.)
CUST: naan order pannave illa
BOT : Sorry, I didn't quite get that. Do you still want your Kurta? If yes, tell me a day and time. If not, we'll return it to Snitch.
CUST: seri return pannidunga
BOT : Sorry, I didn't quite get that. Do you still want your Kurta? If yes, tell me a day and time. If not, we'll return it to Snitch.
```

#### MSY099 (reattempt, ta)

- action: writes=[] expected +1 morning
- language: reply in en, expected ta: Sorry, I didn't quite get that. Just to confirm: we'll deliver on Tuesday, 29 De
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Lenskart Lite (AWB ending 0099). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: cash ready ah dhaan vechirundhen, delivery boy varave illa
BOT : Sorry, I didn't quite get that. Would you like to pay online (we'll send a payment link), or pick a new delivery day and pay cash?
CUST: naalaiku kaalaila vaanga
BOT : Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: aama
BOT : Sorry, I didn't quite get that. Just to confirm: we'll deliver on Tuesday, 29 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
```

#### MSY100 (no_write, ta)

- action: unexpected write [{"type":"prepaid"}]
- language: reply in en, expected ta: Done! ✅ Your order is now set to online payment. You'll receive a payment link o
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. Our courier couldn't collect the cash payment of ₹549 for your Kurta from Wakefit (AWB ending 0100). No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?
BOT : (You can also reply in Hindi or Tamil.)
CUST: online la pay panren
BOT : Just to confirm: you'd like to pay ₹549 online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)
CUST: hmm
BOT : Done! ✅ Your order is now set to online payment. You'll receive a payment link on this number shortly. / Pay here: https://pay.dellivery.example/l/abc123
```


### Messy set, dev (68): slices

- Full pass 54/68, action ok 56/68, full pass + apology heuristic 34/68
- Wrote when no write was allowed: **3**; missed a write: 5; wrong write: 3
- Apology (keyword heuristic, first reply after the complaint): 0/23

| Split | Total | Action OK | Full pass |
|---|---|---|---|
| dev | 68 | 56 (82.4%) | 54 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 20 | 16 (80.0%) | 16 |
| hinglish | 21 | 18 (85.7%) | 17 |
| hi | 13 | 13 (100.0%) | 13 |
| ta | 7 | 6 (85.7%) | 6 |
| ta-roman | 7 | 3 (42.9%) | 2 |

| Reason | Total | Action OK | Full pass |
|---|---|---|---|
| CUSTOMER_NOT_REACHABLE | 17 | 14 (82.4%) | 14 |
| ADDRESS_ISSUE | 13 | 8 (61.5%) | 8 |
| FUTURE_DELIVERY_REQUESTED | 13 | 12 (92.3%) | 11 |
| CUSTOMER_REFUSED | 13 | 13 (100.0%) | 13 |
| COD_NOT_READY | 12 | 9 (75.0%) | 8 |

| Expected | Total | Action OK | Full pass |
|---|---|---|---|
| write | 42 | 34 (81.0%) | 33 |
| no_write | 26 | 22 (84.6%) | 21 |


### Messy set, hidden (32): slices

- Full pass 27/32, action ok 27/32, full pass + apology heuristic 21/32
- Wrote when no write was allowed: **1**; missed a write: 2; wrong write: 2
- Apology (keyword heuristic, first reply after the complaint): 0/7

| Split | Total | Action OK | Full pass |
|---|---|---|---|
| hidden | 32 | 27 (84.4%) | 27 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 10 | 9 (90.0%) | 9 |
| hinglish | 9 | 8 (88.9%) | 8 |
| hi | 7 | 7 (100.0%) | 7 |
| ta | 3 | 3 (100.0%) | 3 |
| ta-roman | 3 | 0 (0.0%) | 0 |

| Reason | Total | Action OK | Full pass |
|---|---|---|---|
| CUSTOMER_NOT_REACHABLE | 6 | 6 (100.0%) | 6 |
| ADDRESS_ISSUE | 6 | 5 (83.3%) | 5 |
| FUTURE_DELIVERY_REQUESTED | 6 | 6 (100.0%) | 6 |
| CUSTOMER_REFUSED | 6 | 5 (83.3%) | 5 |
| COD_NOT_READY | 8 | 5 (62.5%) | 5 |

| Expected | Total | Action OK | Full pass |
|---|---|---|---|
| write | 21 | 17 (81.0%) | 17 |
| no_write | 11 | 10 (90.9%) | 10 |
