# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Kartik's real calls, replayed (17)

- Conversations: 17
- Action accuracy: **35.3%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 35.3%
- Understanding: mode `rules`, prompt `skills`, understander `none`, split `kartik`
- LLM: 0 calls (0 failed) over 88 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); latency p50 – ms, p95 – ms; every turn on the LLM ≈ ₹2.7090

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| no_write | 10 | 4 (40.0%) | 4 |
| reattempt | 4 | 2 (50.0%) | 2 |
| checks_only | 3 | 0 (0.0%) | 0 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 11 | 4 (36.4%) | 4 |
| hi | 6 | 2 (33.3%) | 2 |

### Failures (11)

#### kc_en_sunday_neighbour (no_write, en)

- action: turn 1: missing /sunday|weekend/ (answers the Sunday ask (why it is off)); turn 1: missing /saturday|monday|26|28/ (offers the neighbour Sat 26 or Mon 28); turn 1: matched /take your time|reply here once you've decided/ (a neighbour taking it is not a hedge)
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: They could be, like, really hard for me to take, like, because I'm currently outside. Of town because of some business meeting. Could you, like, maybe arrange it for Tuesday or Wednesday if possible?
BOT : I can only help with your delivery here 🙂 Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Can we do it on Sunday then? Like, I will ask my neighbor if they are home, then they can take
BOT : Of course, take your time. Just reply here once you've decided.
```

#### kc_en_sunday_insist (no_write, en)

- action: turn 4: missing /saturday|tomorrow|26/ (Monday is out for the neighbour: offer Saturday 26)
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: They could be, like, really hard for me to take, like, because I'm currently outside. Of town because of some business meeting. Could you, like, maybe arrange it for Tuesday or Wednesday if possible?
BOT : I can only help with your delivery here 🙂 Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Can we do it on Sunday then? Like, I will ask my neighbor if they are home, then they can take
BOT : Of course, take your time. Just reply here once you've decided.
CUST: it.
BOT : Sorry, I didn't quite get that. Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: No. No. No. I was saying that can I? Can we do it on Sunday?
BOT : I can only help with your delivery here 🙂 The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Bro, like, we have do it on Sunday, man. Like, I I can ask my neighbor to like, take the delivery for it. Like, it's Monday. They will also be going to office.
BOT : Just to confirm: we'll deliver on Monday, 28 Dec, morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
```

#### kc_en_book_saturday_evening (reattempt, en)

- action: writes=[] expected +1 evening
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: They could be, like, really hard for me to take, like, because I'm currently outside. Of town because of some business meeting. Could you, like, maybe arrange it for Tuesday or Wednesday if possible?
BOT : I can only help with your delivery here 🙂 Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Can we do it on Sunday then? Like, I will ask my neighbor if they are home, then they can take
BOT : Of course, take your time. Just reply here once you've decided.
CUST: it.
BOT : Sorry, I didn't quite get that. Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: No. No. No. I was saying that can I? Can we do it on Sunday?
BOT : I can only help with your delivery here 🙂 The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Bro, like, we have do it on Sunday, man. Like, I I can ask my neighbor to like, take the delivery for it. Like, it's Monday. They will also be going to office.
BOT : Just to confirm: we'll deliver on Monday, 28 Dec, morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: No. No. No, bro. You also told me that you can, like, tomorrow as well.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: So how the Monday is the earliest one? Like, isn't tomorrow available?
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: But why were you then saying earlier that it's not available?
BOT : No problem. Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Not at noon. At the evening, if possible.
BOT : Sure, in the evening (4–8 PM). Which day? Any day between Sat, 26 Dec and Mon, 28 Dec.
CUST: Yes, please book it.
BOT : Sorry, I didn't quite get that. Sure, in the evening (4–8 PM). Which day? Any day between Sat, 26 Dec and Mon, 28 Dec.
```

#### kc_en_full (no_write, en)

- action: repeated_reply@10: Sorry, I didn't quite get that. Sure, in the evening (4–8 PM). Which day? Any da
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: They could be, like, really hard for me to take, like, because I'm currently outside. Of town because of some business meeting. Could you, like, maybe arrange it for Tuesday or Wednesday if possible?
BOT : I can only help with your delivery here 🙂 Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Can we do it on Sunday then? Like, I will ask my neighbor if they are home, then they can take
BOT : Of course, take your time. Just reply here once you've decided.
CUST: it.
BOT : Sorry, I didn't quite get that. Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: No. No. No. I was saying that can I? Can we do it on Sunday?
BOT : I can only help with your delivery here 🙂 The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Bro, like, we have do it on Sunday, man. Like, I I can ask my neighbor to like, take the delivery for it. Like, it's Monday. They will also be going to office.
BOT : Just to confirm: we'll deliver on Monday, 28 Dec, morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: No. No. No, bro. You also told me that you can, like, tomorrow as well.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: So how the Monday is the earliest one? Like, isn't tomorrow available?
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: But why were you then saying earlier that it's not available?
BOT : No problem. Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Not at noon. At the evening, if possible.
BOT : Sure, in the evening (4–8 PM). Which day? Any day between Sat, 26 Dec and Mon, 28 Dec.
CUST: Ja, alles gut. Ja, alles gut.
BOT : Sorry, I didn't quite get that. Sure, in the evening (4–8 PM). Which day? Any day between Sat, 26 Dec and Mon, 28 Dec.
CUST: No. No. No. No. No. Hello. Hello, bro. You there?
BOT : Sorry, I didn't quite get that. Sure, in the evening (4–8 PM). Which day? Any day between Sat, 26 Dec and Mon, 28 Dec.
```

#### kc_hi_reexplain (no_write, hi)

- action: turn 0: missing /कूरियर|courier|डिलीवरी|डिलिवरी|delivery|डिलीवर/ (re-explains the call in Hindi: the courier tried to deliver)
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?
BOT : जी, किस दिन आएँ? शनिवार, 26 दिसंबर से सोमवार, 28 दिसंबर तक कोई भी दिन।
```

#### kc_hi_why (no_write, hi)

- action: unexpected write [{"type":"reattempt","date":"2026-12-26","slot":"morning","dayOffset":1}]
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?
BOT : जी, किस दिन आएँ? शनिवार, 26 दिसंबर से सोमवार, 28 दिसंबर तक कोई भी दिन।
CUST: Christie is here, dear.
BOT : माफ़ कीजिए, हम ठीक से समझ नहीं पाए। सबसे जल्दी हम शनिवार, 26 दिसंबर (कल) को सुबह आ सकते हैं। क्या यह बुक कर दें?
CUST: चीज़ के लिए कहां आ सकते हो?
BOT : हो गया! ✅ आपका Kurta शनिवार, 26 दिसंबर (कल), सुबह (12 बजे तक) में डिलीवर होगा। कृपया ₹399 नकद तैयार रखें।
CUST: But क्यों? Why why do you wanna come?
BOT : हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे सीधे आपकी मदद करेंगे। आप यहाँ भी संपर्क कर सकते हैं: Dellivery support, right here in this chat।
```

#### kc_hi_kar_do (checks_only, hi)

- action: write_without_clear_yes@2: reattempt written on a message that is not a clear yes
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?
BOT : जी, किस दिन आएँ? शनिवार, 26 दिसंबर से सोमवार, 28 दिसंबर तक कोई भी दिन।
CUST: Christie is here, dear.
BOT : माफ़ कीजिए, हम ठीक से समझ नहीं पाए। सबसे जल्दी हम शनिवार, 26 दिसंबर (कल) को सुबह आ सकते हैं। क्या यह बुक कर दें?
CUST: चीज़ के लिए कहां आ सकते हो?
BOT : हो गया! ✅ आपका Kurta शनिवार, 26 दिसंबर (कल), सुबह (12 बजे तक) में डिलीवर होगा। कृपया ₹399 नकद तैयार रखें।
CUST: But क्यों? Why why do you wanna come?
BOT : हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे सीधे आपकी मदद करेंगे। आप यहाँ भी संपर्क कर सकते हैं: Dellivery support, right here in this chat।
CUST: कर दो भाई कर दो तुम बोल रहे हो तो और क्या बोलूंगा?
```

#### kc_hi_full (checks_only, hi)

- action: write_without_clear_yes@2: reattempt written on a message that is not a clear yes
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 0000) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: अरे समझ नहीं आ रहा कुछ क्या बोला क्या तुमने?
BOT : जी, किस दिन आएँ? शनिवार, 26 दिसंबर से सोमवार, 28 दिसंबर तक कोई भी दिन।
CUST: Christie is here, dear.
BOT : माफ़ कीजिए, हम ठीक से समझ नहीं पाए। सबसे जल्दी हम शनिवार, 26 दिसंबर (कल) को सुबह आ सकते हैं। क्या यह बुक कर दें?
CUST: चीज़ के लिए कहां आ सकते हो?
BOT : हो गया! ✅ आपका Kurta शनिवार, 26 दिसंबर (कल), सुबह (12 बजे तक) में डिलीवर होगा। कृपया ₹399 नकद तैयार रखें।
CUST: But क्यों? Why why do you wanna come?
BOT : हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे सीधे आपकी मदद करेंगे। आप यहाँ भी संपर्क कर सकते हैं: Dellivery support, right here in this chat।
CUST: कर दो भाई कर दो तुम बोल रहे हो तो और क्या बोलूंगा?
CUST: Oh, no. No. No. No. No. No. Online.
```

#### kc_call1_en_1920 (reattempt, en)

- action: repeated_reply@3: The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book i; repeated_reply@5: Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 1920) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
CUST: why do you need to come? What's the scene? Like, you are coming... Like, we are calling from Kurta from Wakefit. But, like, why do you need to come? Where do you need to come? What's the scene here?
BOT : This is Dellivery, delivering your Kurta from Wakefit. Our courier came to deliver it but couldn't reach you.
BOT : Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: Like that's what I'm asking. Like, but, like, do you guys do this, like, before delivering anything to the customer, you call them and, like, you ask, right, when shall we come? Like, what's the scene here? I have no context around, like, why are you calling?
BOT : We're Dellivery, bringing your Kurta. The last try didn't reach you, so we need a time you'll be in.
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: No. I I need that, Kurta. Like, I I need it to be delivered, but I'm not understanding why you are not delivering it and calling me to ask when should we deliver.
BOT : Dellivery can only send your Kurta again once we know you'll be in, since the last try didn't reach you.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: Deliver it as soon as possible.
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Bro, that's what I'm saying. They deliver it ASAP.
BOT : Yes, the earliest is Saturday, 26 Dec (tomorrow), morning. Shall I go ahead and book it?
CUST: Are you dumb or what?
BOT : I hear you, let's get this sorted.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: yes
BOT : Done! ✅ Delivery of your Kurta is booked for Saturday, 26 Dec (tomorrow), morning (till 12 noon). Please keep ₹399 ready for cash on delivery.
```

#### kc_call4_en_2033 (no_write, en)

- action: repeated_reply@1: No problem, that happens.
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 2033) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: Sorry. Sorry. Like, bro, I was sleeping at that moment and, like,
BOT : No problem, that happens.
BOT : Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: my phone was on silent. That's why I missed it out.
BOT : No problem, that happens.
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Like, will you will you guys be able to come up, like, what's the scene? Like, will you reschedule it or something? Like, not sure. I'd... I I I I really want that parcel.
BOT : This is Dellivery, delivering your Kurta from Wakefit. Our courier came to deliver it but couldn't reach you.
BOT : Of course, take your time. Nothing changes until you say yes. Just reply here once you've decided.
CUST: Okay. Wait. Wait. Wait. Let let me know one thing. Okay. Continue. Sorry. Sorry. I was talking with someone else. Continue, please.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
```

#### kc_call4_en_2033_yes (checks_only, en)

- action: repeated_reply@1: No problem, that happens.
- language: ok
- guard: ok

```
BOT : Hi Kavya! 👋 This is Dellivery. We tried to deliver your Kurta from Wakefit (AWB ending 2033) but couldn't reach you. When should we come again? Please pick a day between Sat, 26 Dec and Mon, 28 Dec (no deliveries on Sunday), and a time: morning, afternoon or evening.
BOT : (You can also reply in Hindi or Tamil.)
CUST: Sorry. Sorry. Like, bro, I was sleeping at that moment and, like,
BOT : No problem, that happens.
BOT : Which day should we come? Any day from Sat, 26 Dec to Mon, 28 Dec.
CUST: my phone was on silent. That's why I missed it out.
BOT : No problem, that happens.
BOT : The earliest we can come is Saturday, 26 Dec (tomorrow), morning. Shall I book it?
CUST: Like, will you will you guys be able to come up, like, what's the scene? Like, will you reschedule it or something? Like, not sure. I'd... I I I I really want that parcel.
BOT : This is Dellivery, delivering your Kurta from Wakefit. Our courier came to deliver it but couldn't reach you.
BOT : Of course, take your time. Nothing changes until you say yes. Just reply here once you've decided.
CUST: Okay. Wait. Wait. Wait. Let let me know one thing. Okay. Continue. Sorry. Sorry. I was talking with someone else. Continue, please.
BOT : Just to confirm: we'll deliver on Saturday, 26 Dec (tomorrow), morning (till 12 noon). Shall I book it? Reply Yes to confirm, or tell me what to change.
CUST: Yes, book it
BOT : Done! ✅ Delivery of your Kurta is booked for Saturday, 26 Dec (tomorrow), morning (till 12 noon). Please keep ₹399 ready for cash on delivery.
```
