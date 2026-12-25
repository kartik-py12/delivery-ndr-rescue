// Spoken wording for the chat templates a call hears most. The chat copy is written for a screen
// ("Reply Yes to confirm", "What time suits you: morning, afternoon or evening?"); read aloud it sounds
// like an IVR (Kartik's test calls, 25 Dec). Each entry matches the sentence a template in
// src/lib/agent/templates.ts produces and says the same facts the way a good phone agent would.
//
// Dates and slots stay in their written form here ("Sat, 26 Dec (tomorrow)", "evening (4–8 PM)");
// toSpeakable turns them into speech afterwards. A reply no entry matches (a brand override, a model
// rewording, a template that changed) is still spoken, in its chat wording, so an entry can only make a
// line sound better, never drop one. tests/voice.spoken.test.ts renders the real templates through this
// file, so a template that drifts from these shapes fails a test instead of quietly sounding robotic.
//
// Tamil is left in its chat wording until a native speaker writes the spoken lines.

import type { Lang } from "@/lib/brands/config";
import { offerHelp, reasonSentence } from "@/lib/agent/templates";
import { spokenReason } from "./lines";

const EN_DAY = String.raw`(?:(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day|Sun|Mon|Tue|Wed|Thu|Fri|Sat), \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: \([^)]*\))?`;
const HI_DAY = String.raw`(?:रविवार|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार), \d{1,2} (?:जनवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर)(?: \([^)]*\))?`;
const EN_SLOT = String.raw`(?:morning|afternoon|evening)(?: \([^)]*\))?`;
const HL_SLOT = String.raw`(?:subah|dopahar|shaam)(?: \([^)]*\))?`;
const HI_SLOT = String.raw`(?:सुबह|दोपहर|शाम)(?: \([^)]*\))?`;
const AMOUNT = String.raw`₹([\d,]+)`;

// How a slot is said: on its own ("in the evening"), and with its window for a read-back.
const SLOT_SPOKEN: Record<Exclude<Lang, "ta">, Record<string, [string, string]>> = {
  en: {
    morning: ["in the morning", "before noon"],
    afternoon: ["in the afternoon", "between twelve and four"],
    evening: ["in the evening", "between four and eight"],
  },
  hinglish: {
    subah: ["subah", "12 baje se pehle"],
    dopahar: ["dopahar mein", "12 se 4 baje ke beech"],
    shaam: ["shaam ko", "4 se 8 baje ke beech"],
  },
  hi: {
    सुबह: ["सुबह", "12 बजे से पहले"],
    दोपहर: ["दोपहर में", "12 से 4 बजे के बीच"],
    शाम: ["शाम को", "4 से 8 बजे के बीच"],
  },
};

function slotWord(slot: string): string {
  return slot.replace(/\s*\(.*$/, "").trim();
}

/** "evening (4–8 PM)" -> "in the evening, between four and eight" (the window only for a read-back). */
export function slotPhrase(slot: string, lang: Lang, withWindow = true): string {
  if (lang === "ta") return slot;
  const s = SLOT_SPOKEN[lang][slotWord(slot)];
  if (!s) return slot;
  if (!withWindow) return s[0];
  return `${s[0]} ${s[1]}`;
}

const OR_RE: Record<Exclude<Lang, "ta">, RegExp> = { en: /,\s*|\s+or\s+/, hinglish: /,\s*|\s+ya\s+/, hi: /,\s*|\s+या\s+/ };
const OR_WORD: Record<Exclude<Lang, "ta">, string> = { en: "or", hinglish: "ya", hi: "या" };

function orList(items: string[], word: string): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
}

/** The time question, asked the way people ask it: "Would you like it in the morning, afternoon or evening?" */
function timeQuestion(slots: string, lang: Exclude<Lang, "ta">): string {
  const words = slots.split(OR_RE[lang]).map((s) => slotWord(s)).filter(Boolean);
  const single = words.length === 1;
  switch (lang) {
    case "en":
      return single ? `Would the ${words[0]} work for you?` : `Would you like it in the ${orList(words, "or")}?`;
    case "hinglish": {
      const forms = words.map((w) => SLOT_SPOKEN.hinglish[w]?.[0] ?? w);
      return single ? `${cap(forms[0])} aa jaayein?` : `Kab aayein, ${orList(forms, OR_WORD.hinglish)}?`;
    }
    case "hi": {
      const forms = words.map((w) => SLOT_SPOKEN.hi[w]?.[0] ?? w);
      return single ? `${forms[0]} आ जाएँ?` : `कब आएँ, ${orList(forms, OR_WORD.hi)}?`;
    }
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The address read-back (confirmAddress) is four lines on screen; on a call it is one sentence, with
// the landmark only when there is one.
const ADDRESS_READBACK: Record<Lang, RegExp> = {
  en: /Just to confirm, your new address is:\n(.+)\nLandmark: (.+)\n(.+) – (\d{6})\nIs this correct\? Reply Yes to confirm, or tell me what to change\./g,
  hinglish: /Confirm kar lein, aapka naya address:\n(.+)\nLandmark: (.+)\n(.+) – (\d{6})\nKya yeh sahi hai\? Haan likhiye, ya bataiye kya badalna hai\./g,
  hi: /पुष्टि कर लें, आपका नया पता:\n(.+)\nलैंडमार्क: (.+)\n(.+) – (\d{6})\nक्या यह सही है\? पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।/g,
  ta: /உறுதிசெய்கிறோம், உங்கள் புதிய முகவரி:\n(.+)\nஅடையாளம்: (.+)\n(.+) – (\d{6})\nஇது சரியா\? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்\./g,
};
const NO_LANDMARK = /^(none|koi nahi|कोई नहीं|இல்லை)$/;

function landmarkPart(lm: string, lang: Lang): string {
  if (NO_LANDMARK.test(lm.trim())) return "";
  switch (lang) {
    case "en":
      return `, near ${lm}`;
    case "hinglish":
      return `, ${lm} ke paas`;
    case "hi":
      return `, ${lm} के पास`;
    case "ta":
      return `, ${lm} அருகில்`;
  }
}

type Entry = [RegExp, (...m: string[]) => string];

function entries(lang: Exclude<Lang, "ta">): Entry[] {
  const tq = (s: string) => timeQuestion(s, lang);
  const sp = (s: string) => slotPhrase(s, lang);
  switch (lang) {
    case "en":
      return [
        [new RegExp(String.raw`Which day should we come\? Any day from (${EN_DAY}) to (${EN_DAY})\.`, "g"), (_m, a, b) => `Which day suits you, between ${a} and ${b}?`],
        [new RegExp(String.raw`We can come on (${EN_DAY})\. What time suits you: ([^?]+)\?`, "g"), (_m, d, s) => `We can come on ${d}. ${tq(s)}`],
        [
          new RegExp(String.raw`Sure, in the (${EN_SLOT})\. Which day\? Any day between (${EN_DAY}) and (${EN_DAY})\.`, "g"),
          (_m, s, a, b) => `Sure, ${slotPhrase(s, "en", false)}. Which day, between ${a} and ${b}?`,
        ],
        [new RegExp(String.raw`Sure, (${EN_DAY})\. What time suits you: ([^?]+)\?`, "g"), (_m, d, s) => `Sure, ${d}. ${tq(s)}`],
        [new RegExp(String.raw`How about (${EN_DAY})\? What time suits you: ([^?]+)\?`, "g"), (_m, d, s) => `We can come ${d}. ${tq(s)}`],
        [
          new RegExp(String.raw`The nearest option is (${EN_DAY}), (${EN_SLOT})\. Shall I book it\? Reply Yes to confirm, or tell me another day\.`, "g"),
          (_m, d, s) => `The earliest we can come is ${d}, ${sp(s)}. Shall I book that?`,
        ],
        [new RegExp(String.raw`The earliest we can come is (${EN_DAY}), (${EN_SLOT})\. Shall I book it\?`, "g"), (_m, d, s) => `The earliest we can come is ${d}, ${slotPhrase(s, "en", false)}. Shall I book it?`],
        [new RegExp(String.raw`Yes, the earliest is (${EN_DAY}), (${EN_SLOT})\. Shall I go ahead and book it\?`, "g"), (_m, d, s) => `Yes, the earliest is ${d}, ${slotPhrase(s, "en", false)}. Shall I book it?`],
        [new RegExp(String.raw`So that's (${EN_DAY}), (${EN_SLOT})\. Shall I go ahead and book it\?`, "g"), (_m, d, s) => `So that's ${d}, ${slotPhrase(s, "en", false)}. Shall I book it?`],
        [
          new RegExp(String.raw`Just to confirm: we'll deliver on (${EN_DAY}), (${EN_SLOT})\. Shall I book it\? Reply Yes to confirm, or tell me what to change\.`, "g"),
          (_m, d, s) => `Just to confirm, that's ${d}, ${sp(s)}. Shall I book it?`,
        ],
        [
          new RegExp(String.raw`Done! ✅ Delivery of your (.+?) is booked for (${EN_DAY}), (${EN_SLOT})\.(?: Please keep ${AMOUNT} ready for cash on delivery\.)?`, "g"),
          (_m, item, d, s, amt) => `All done! We'll bring your ${item} on ${d}, ${sp(s)}.${amt ? ` Please keep ₹${amt} ready in cash.` : ""}`,
        ],
        [
          new RegExp(String.raw`This is your (.+?) from (.+?)( \(AWB ending \w+\))?, ${AMOUNT} to pay on delivery\.`, "g"),
          (_m, item, brand, awb, amt) => `It's your ${item} from ${brand}${awb ?? ""}, and it's ₹${amt}, cash on delivery.`,
        ],
        [new RegExp(String.raw`This is your (.+?) from (.+?)( \(AWB ending \w+\))?, already paid\.`, "g"), (_m, item, brand, awb) => `It's your ${item} from ${brand}${awb ?? ""}, and it's already paid.`],
        [/This is Dellivery, delivering your (.+?) from (.+?)\./g, (_m, item, brand) => `I'm calling from Dellivery about your ${item} from ${brand}.`],
        [/I'm really sorry about this, it shouldn't have happened\. I've noted what you told us\./g, () => "I'm sorry about that, I've noted it."],
        [/Sorry, I didn't quite get that\./g, () => "Sorry, I didn't catch that."],
        [/I can only help with your delivery here\b/g, () => "I can only help with your delivery on this call."],
        [/I'm Dellivery's automated assistant\W*A person from our team can take over anytime\W+just say so\./g, () => "I'm Dellivery's automated assistant. If you'd like a person from our team instead, just say so."],
        [
          /Sure, I've passed this chat to a person on our delivery team\. Their reply will come right here in this chat\.(?: You can also reach us at: .*)?$/g,
          () => "Sure, I've passed this to a person on our delivery team. They'll get back to you on chat.",
        ],
        [/I'll pass this to our delivery team so they can help you directly\.(?: You can also reach us at: .*)?$/g, () => "I'll pass this to our delivery team, and they'll get back to you."],
        [/we can't set up a pickup from our hub in this chat\./g, () => "we can't set up a pickup from our hub on this call."],
        [
          /Understood\. If you change your mind, we can still deliver it on a day that suits you\. Otherwise, shall we return it to (.+?)\? Reply Yes to return it, or tell me a day for delivery\./g,
          (_m, b) => `Understood. We can still deliver it another day if you change your mind. Otherwise, shall we return it to ${b}?`,
        ],
        [
          /Thanks for letting us know\. Sometimes a family member places an order — if you'd like it, we can deliver on another day\. Otherwise, shall we cancel the delivery and return it to (.+?)\? Reply Yes to return it, or tell me a day for delivery\./g,
          (_m, b) => `Thanks for telling us. Sometimes a family member orders it, and we can still deliver it another day. Otherwise, shall we return it to ${b}?`,
        ],
        [ADDRESS_READBACK.en, (_m, line, lm, city, pin) => `Just to confirm, that's ${line}${landmarkPart(lm, "en")}, ${city} ${pin}. Is that right?`],
        [/Just reply here once you've decided\./g, () => "Just tell me once you've decided."],
        [/Sorry, today's delivery slots are already over\./g, () => "Today's slots are already over."],
        [/Do you still want your (.+?)\? If yes, tell me a day and time\.(?: If not, we'll return it to [^.]+\.)?/g, (_m, item) => `Do you still want your ${item}?`],
        [/Would you like to pay online \(we'll send a payment link\), or pick a new delivery day and pay cash\?/g, () => "Would you rather pay online, or pay cash on a new day?"],
      ];
    case "hinglish":
      return [
        [new RegExp(String.raw`Kaunse din aayein\? (${EN_DAY}) se (${EN_DAY}) tak koi bhi din\.`, "g"), (_m, a, b) => `Kaunsa din chalega, ${a} se ${b} tak?`],
        [new RegExp(String.raw`Hum (${EN_DAY}) ko aa sakte hain\. Kis time aayein: ([^?]+)\?`, "g"), (_m, d, s) => `Hum ${d} ko aa sakte hain. ${tq(s)}`],
        [
          new RegExp(String.raw`Theek hai, (${HL_SLOT}) mein\. Kaunse din aayein\? (${EN_DAY}) se (${EN_DAY}) tak koi bhi din\.`, "g"),
          (_m, s, a, b) => `Theek hai, ${slotPhrase(s, "hinglish", false)}. Kis din aayein, ${a} se ${b} tak?`,
        ],
        [new RegExp(String.raw`Theek hai, (${EN_DAY})\. Kis time aayein: ([^?]+)\?`, "g"), (_m, d, s) => `Theek hai, ${d}. ${tq(s)}`],
        [new RegExp(String.raw`(${EN_DAY}) kaisa rahega\? Kis time aayein: ([^?]+)\?`, "g"), (_m, d, s) => `Hum ${d} aa sakte hain. ${tq(s)}`],
        [new RegExp(String.raw`Sabse jaldi hum (${EN_DAY}), (${HL_SLOT}) mein aa sakte hain\. Book kar dein\?`, "g"), (_m, d, s) => `Sabse jaldi hum ${d}, ${slotPhrase(s, "hinglish", false)} aa sakte hain. Book kar dein?`],
        [
          new RegExp(String.raw`Sabse nazdeeki option hai (${EN_DAY}), (${HL_SLOT})\. Kya yeh book kar dein\? Haan likhiye, ya koi aur din bataiye\.`, "g"),
          (_m, d, s) => `Sabse jaldi hum ${d}, ${sp(s)} aa sakte hain. Book kar dein?`,
        ],
        [
          new RegExp(String.raw`Confirm kar lein: delivery (${EN_DAY}), (${HL_SLOT}) mein hogi\. Book kar dein\? Haan likhiye, ya bataiye kya badalna hai\.`, "g"),
          (_m, d, s) => `Ek baar confirm kar lein, ${d}, ${sp(s)}. Book kar dein?`,
        ],
        [
          new RegExp(String.raw`Ho gaya! ✅ Aapka (.+?) (${EN_DAY}), (${HL_SLOT}) mein deliver hoga\.(?: Please ${AMOUNT} cash ready rakhiye\.)?`, "g"),
          (_m, item, d, s, amt) => `Ho gaya! ${d}, ${sp(s)} aapke ${item} ki delivery ho jayegi.${amt ? ` Bas ₹${amt} cash ready rakhiyega.` : ""}`,
        ],
        [/Yeh Dellivery hai, aapka (.+?) wala (.+?) deliver kar rahe hain\./g, (_m, brand, item) => `Hum Dellivery se call kar rahe hain, aapke ${brand} wale ${item} ke baare mein.`],
        [/Iske liye sach mein maafi chahte hain, aisa nahi hona chahiye tha\. Aapki baat humne note kar li hai\./g, () => "Iske liye maafi chahte hain, humne note kar liya hai."],
        [
          /Main Dellivery ka automated assistant hoon\W*Aap chahein toh hamari team ka koi member aapse baat kar sakta hai\W+bas bata dijiye\./g,
          () => "Main Dellivery ka automated assistant hoon. Aap chahein toh hamari team ke kisi member se baat kar sakte hain, bas bata dijiye.",
        ],
        [/Yahan hum sirf aapki delivery mein madad kar sakte hain\b/g, () => "Is call par hum sirf aapki delivery mein madad kar sakte hain."],
        [
          /Bilkul, yeh chat hamari delivery team ke ek vyakti ko de di hai\. Unka jawab isi chat mein aayega\.(?: Aap yahan bhi baat kar sakte hain: .*)?$/g,
          () => "Bilkul, yeh baat hamari delivery team ke ek vyakti tak pahuncha di hai. Unka jawab aapko chat par milega.",
        ],
        [/Hum yeh hamari delivery team ko bhej rahe hain, woh seedha aapki madad karenge\.(?: Aap yahan bhi contact kar sakte hain: .*)?$/g, () => "Hum yeh hamari delivery team ko bhej rahe hain, woh aapse sampark karenge."],
        [/hub se pickup hum is chat mein arrange nahi kar sakte\./g, () => "hub se pickup hum is call par arrange nahi kar sakte."],
        [
          /Samajh gaye\. Agar mann badle, toh hum aapke hisaab se kisi bhi din deliver kar sakte hain\. Warna kya ise (.+?) ko wapas bhej dein\? Wapas bhejne ke liye Haan likhiye, ya delivery ka din bataiye\./g,
          (_m, b) => `Samajh gaye. Mann badle toh hum kisi aur din deliver kar denge. Warna kya ise ${b} ko wapas bhej dein?`,
        ],
        [ADDRESS_READBACK.hinglish, (_m, line, lm, city, pin) => `Ek baar confirm kar lein, ${line}${landmarkPart(lm, "hinglish")}, ${city} ${pin}. Sahi hai?`],
        [/Decide karke yahin reply kar dijiye\./g, () => "Decide karke bata dijiye."],
        [/Sorry, aaj ke saare delivery slots khatam ho gaye hain\./g, () => "Aaj ke slots khatam ho gaye hain."],
        [/Kya aapko abhi bhi apna (.+?) chahiye\? Agar haan, toh din aur time bata dijiye\.(?: Agar nahi, toh hum ise [^.]+ ko wapas bhej denge\.)?/g, (_m, item) => `Kya aapko abhi bhi apna ${item} chahiye?`],
        [/Aap online pay karna chahenge \(hum link bhej denge\), ya naya din chunkar cash denge\?/g, () => "Aap online pay karenge, ya naye din cash denge?"],
      ];
    case "hi":
      return [
        [new RegExp(String.raw`किस दिन आएँ\? (${HI_DAY}) से (${HI_DAY}) तक कोई भी दिन।`, "g"), (_m, a, b) => `कौन-सा दिन ठीक रहेगा, ${a} से ${b} तक?`],
        [new RegExp(String.raw`हम (${HI_DAY}) को आ सकते हैं। किस समय आएँ: ([^?]+)\?`, "g"), (_m, d, s) => `हम ${d} को आ सकते हैं। ${tq(s)}`],
        [
          new RegExp(String.raw`ठीक है, (${HI_SLOT}) में। किस दिन आएँ\? (${HI_DAY}) से (${HI_DAY}) के बीच कोई भी दिन।`, "g"),
          (_m, s, a, b) => `ठीक है, ${slotPhrase(s, "hi", false)}। किस दिन आएँ, ${a} से ${b} तक?`,
        ],
        [new RegExp(String.raw`ठीक है, (${HI_DAY})। किस समय आएँ: ([^?]+)\?`, "g"), (_m, d, s) => `ठीक है, ${d}। ${tq(s)}`],
        [new RegExp(String.raw`(${HI_DAY}) कैसा रहेगा\? किस समय आएँ: ([^?]+)\?`, "g"), (_m, d, s) => `हम ${d} आ सकते हैं। ${tq(s)}`],
        [
          new RegExp(String.raw`सबसे नज़दीकी विकल्प है (${HI_DAY}), (${HI_SLOT})। क्या यह बुक कर दें\? पुष्टि के लिए "हाँ" लिखें, या कोई और दिन बताइए।`, "g"),
          (_m, d, s) => `सबसे जल्दी हम ${d}, ${sp(s)} आ सकते हैं। बुक कर दें?`,
        ],
        [
          new RegExp(String.raw`पुष्टि कर लें: डिलीवरी (${HI_DAY}), (${HI_SLOT}) में होगी। क्या बुक कर दें\? पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।`, "g"),
          (_m, d, s) => `एक बार कन्फ़र्म कर लें, ${d}, ${sp(s)}। बुक कर दें?`,
        ],
        [
          new RegExp(String.raw`हो गया! ✅ आपका (.+?) (${HI_DAY}), (${HI_SLOT}) में डिलीवर होगा।(?: कृपया ${AMOUNT} नकद तैयार रखें।)?`, "g"),
          (_m, item, d, s, amt) => `हो गया! ${d}, ${sp(s)} आपके ${item} की डिलीवरी हो जाएगी।${amt ? ` बस ₹${amt} कैश तैयार रखिएगा।` : ""}`,
        ],
        [/यह Dellivery है, आपका (.+?) वाला (.+?) डिलीवर कर रहे हैं।/g, (_m, brand, item) => `हम Dellivery से कॉल कर रहे हैं, आपके ${brand} वाले ${item} के बारे में।`],
        [/इसके लिए हमें सच में खेद है, ऐसा नहीं होना चाहिए था। आपकी बात हमने नोट कर ली है।/g, () => "इसके लिए माफ़ी चाहते हैं, हमने नोट कर लिया है।"],
        [
          /मैं Dellivery का स्वचालित \(automated\) सहायक हूँ\W*आप चाहें तो हमारी टीम का कोई सदस्य आपसे बात कर सकता है\W+बस बता दीजिए।/g,
          () => "मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। आप चाहें तो हमारी टीम के किसी सदस्य से बात कर सकते हैं, बस बता दीजिए।",
        ],
        [/यहाँ हम सिर्फ़ आपकी डिलीवरी में मदद कर सकते हैं/g, () => "इस कॉल पर हम सिर्फ़ आपकी डिलीवरी में मदद कर सकते हैं।"],
        [
          /ज़रूर, यह चैट हमारी डिलीवरी टीम के एक व्यक्ति को दे दी है। उनका जवाब इसी चैट में आएगा।(?: आप यहाँ भी संपर्क कर सकते हैं: .*)?$/g,
          () => "ज़रूर, यह बात हमारी डिलीवरी टीम के एक व्यक्ति तक पहुँचा दी है। उनका जवाब आपको चैट पर मिलेगा।",
        ],
        [/हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे सीधे आपकी मदद करेंगे।(?: आप यहाँ भी संपर्क कर सकते हैं: .*)?$/g, () => "हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे आपसे संपर्क करेंगे।"],
        [/हब से पिकअप हम इस चैट में तय नहीं कर सकते।/g, () => "हब से पिकअप हम इस कॉल पर तय नहीं कर सकते।"],
        [
          /समझ गए। अगर आपका मन बदले, तो हम आपकी सुविधा के दिन डिलीवरी कर सकते हैं। नहीं तो, क्या हम इसे (.+?) को वापस भेज दें\? वापस भेजने के लिए "हाँ" लिखें, या डिलीवरी का दिन बताइए।/g,
          (_m, b) => `समझ गए। मन बदले तो हम किसी और दिन डिलीवरी कर देंगे। नहीं तो, क्या इसे ${b} को वापस भेज दें?`,
        ],
        [ADDRESS_READBACK.hi, (_m, line, lm, city, pin) => `एक बार कन्फ़र्म कर लें, ${line}${landmarkPart(lm, "hi")}, ${city} ${pin}। सही है?`],
        [/तय करके यहीं जवाब दे दीजिए।/g, () => "तय करके बता दीजिए।"],
        [/माफ़ कीजिए, आज के सभी डिलीवरी स्लॉट खत्म हो चुके हैं।/g, () => "आज के स्लॉट खत्म हो चुके हैं।"],
        [/क्या आपको अब भी अपना (.+?) चाहिए\? अगर हाँ, तो दिन और समय बताइए।(?: अगर नहीं, तो हम इसे [^।]+ को वापस भेज देंगे।)?/g, (_m, item) => `क्या आपको अब भी अपना ${item} चाहिए?`],
        [/क्या आप ऑनलाइन भुगतान करना चाहेंगे \(हम लिंक भेज देंगे\), या नया दिन चुनकर नकद देंगे\?/g, () => "आप ऑनलाइन भुगतान करेंगे, या नए दिन नकद देंगे?"],
      ];
  }
}

const CACHE = new Map<Lang, Entry[]>();

/**
 * Rewrites known chat template sentences into their spoken form. `reasonCode` lets the
 * "why we got in touch" sentence use the call's own wording (see spokenReason in lines.ts).
 */
export function spokenPhrases(text: string, lang: Lang, reasonCode?: string | null): string {
  let t = text;
  if (reasonCode) {
    const why = reasonSentence(lang, reasonCode);
    const spoken = spokenReason(lang, reasonCode);
    // In an answer the next question follows, so the opening's "so let's pick a new time" tail goes.
    const fact = spoken.replace(/, so let's [^.]*\./, ".");
    if (why && fact) t = t.replace(new RegExp(`${escapeRe(why)}(?:\\s*${escapeRe(offerHelp(lang))})?`, "g"), fact);
  }
  if (lang === "ta")
    return (
      t
        .replace(ADDRESS_READBACK.ta, (_m, line: string, lm: string, city: string, pin: string) => `உறுதிசெய்கிறோம்: ${line}${landmarkPart(lm, "ta")}, ${city} ${pin}. இது சரியா?`)
        // The chat's "reply ஆம் to confirm, or tell me ..." after a read-back: the question already asks it.
        .replace(/\s*(?:உறுதிசெய்ய|மாற்ற|திருப்பி அனுப்ப) "ஆம்" என்று பதிலளியுங்கள், அல்லது [^.]*சொல்லுங்கள்\./g, "")
    );
  let list = CACHE.get(lang);
  if (!list) {
    list = entries(lang);
    CACHE.set(lang, list);
  }
  for (const [re, fn] of list) t = t.replace(re, fn as (...a: string[]) => string);
  return t;
}
