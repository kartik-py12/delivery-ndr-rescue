// Vetted reply templates in English, Hindi (Devanagari), Hinglish (Roman, as North Indians text)
// and Tamil (Tamil script). The engine never sends free-form model text: every reply is built here.
// Hindi and Tamil use polite forms (आप / நீங்கள்) and neutral "we" so the bot never needs a gender.

import type { Lang, Tone } from "@/lib/brands/config";
import type { Slot } from "@/lib/tms/types";
import { dayInfo, type DayProblem } from "./time";

export type { Lang };

// ---------------- dates and slots ----------------

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HI_DAYS = ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"];
const HI_MONTHS = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"];
const TA_DAYS = ["ஞாயிறு", "திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி"];
const TA_MONTHS = ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"];

const RELATIVE: Record<Lang, string[]> = {
  en: ["today", "tomorrow", "day after tomorrow"],
  hinglish: ["aaj", "kal", "parso"],
  hi: ["आज", "कल", "परसों"],
  ta: ["இன்று", "நாளை", "நாளை மறுநாள்"],
};

/** Full read-back of a day: weekday + date (+ relative word), e.g. "Tuesday, 29 Dec (tomorrow)". */
export function dayLabel(now: Date, offset: number, lang: Lang): string {
  const d = dayInfo(now, offset);
  const rel = RELATIVE[lang][offset];
  const relPart = rel ? ` (${rel})` : "";
  switch (lang) {
    case "hi":
      return `${HI_DAYS[d.weekday]}, ${d.day} ${HI_MONTHS[d.month - 1]}${relPart}`;
    case "ta":
      return `${d.day} ${TA_MONTHS[d.month - 1]}, ${TA_DAYS[d.weekday]}${relPart}`;
    default:
      return `${EN_DAYS[d.weekday]}, ${d.day} ${EN_MONTHS[d.month - 1]}${relPart}`;
  }
}

/** Short form for ranges: "Mon, 28 Dec". */
export function shortDay(now: Date, offset: number, lang: Lang): string {
  const d = dayInfo(now, offset);
  switch (lang) {
    case "hi":
      return `${HI_DAYS[d.weekday]}, ${d.day} ${HI_MONTHS[d.month - 1]}`;
    case "ta":
      return `${d.day} ${TA_MONTHS[d.month - 1]} (${TA_DAYS[d.weekday]})`;
    default:
      return `${EN_DAYS[d.weekday].slice(0, 3)}, ${d.day} ${EN_MONTHS[d.month - 1]}`;
  }
}

const SLOT_LABEL: Record<Lang, Record<Slot, string>> = {
  en: { morning: "morning (till 12 noon)", afternoon: "afternoon (12–4 PM)", evening: "evening (4–8 PM)" },
  hinglish: { morning: "subah (12 baje tak)", afternoon: "dopahar (12–4 baje)", evening: "shaam (4–8 baje)" },
  hi: { morning: "सुबह (12 बजे तक)", afternoon: "दोपहर (12–4 बजे)", evening: "शाम (4–8 बजे)" },
  ta: { morning: "காலை (மதியம் 12 மணி வரை)", afternoon: "மதியம் (12–4 மணி)", evening: "மாலை (4–8 மணி)" },
};

// On a call the clock times are left out: "morning, afternoon or evening" is easy to hear.
const SLOT_BARE: Record<Lang, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};

export function slotLabel(slot: Slot, lang: Lang, bare = false): string {
  return (bare ? SLOT_BARE : SLOT_LABEL)[lang][slot];
}

const OR: Record<Lang, string> = { en: "or", hinglish: "ya", hi: "या", ta: "அல்லது" };
const AND: Record<Lang, string> = { en: "and", hinglish: "aur", hi: "और", ta: "மற்றும்" };

function joinList(items: string[], lang: Lang, word: Record<Lang, string>): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${word[lang]} ${items[items.length - 1]}`;
}

export function slotsList(slots: Slot[], lang: Lang, bare = false): string {
  return joinList(slots.map((s) => slotLabel(s, lang, bare)), lang, OR);
}

// ---------------- shared bits ----------------

export interface Persona {
  lang: Lang;
  tone: Tone;
  name: string;
  item: string;
  brand: string;
  awb4: string;
  amount: number;
  ops: string;
}

function greet(p: Persona): string {
  const f = p.tone === "friendly";
  switch (p.lang) {
    case "en":
      return f ? `Hi ${p.name}! 👋` : `Hello ${p.name},`;
    case "hinglish":
      return f ? `Hi ${p.name}! 👋` : `Namaste ${p.name} ji,`;
    case "hi":
      return f ? `नमस्ते ${p.name} जी! 🙏` : `नमस्ते ${p.name} जी,`;
    case "ta":
      return f ? `வணக்கம் ${p.name}! 🙏` : `வணக்கம் ${p.name},`;
  }
}

const INTRO: Record<Lang, string> = {
  en: "This is Dellivery.",
  hinglish: "Yeh Dellivery ka message hai.",
  hi: "यह Dellivery की ओर से संदेश है।",
  ta: "இது Dellivery-யிலிருந்து வரும் செய்தி.",
};

function parcel(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `your ${p.item} from ${p.brand} (AWB ending ${p.awb4})`;
    case "hinglish":
      return `aapka ${p.item} (${p.brand}, AWB ...${p.awb4})`;
    case "hi":
      return `आपका ${p.item} (${p.brand}, AWB …${p.awb4})`;
    case "ta":
      return `உங்கள் ${p.item} (${p.brand}, AWB …${p.awb4})`;
  }
}

const SUNDAY_NOTE: Record<Lang, string> = {
  en: " (no deliveries on Sunday)",
  hinglish: " (Sunday ko delivery nahi hoti)",
  hi: " (रविवार को डिलीवरी नहीं होती)",
  ta: " (ஞாயிற்றுக்கிழமை டெலிவரி இல்லை)",
};

export interface SlotMenu {
  from: string;
  to: string;
  sunday: boolean;
  slots: string;
  /** On a call: ask for the day first (the time comes next), with no Sunday note. */
  voice?: boolean;
}

/** On a call, one thing at a time: the day (or, when only one day is left, the time). */
function askDayOnCall(lang: Lang, m: SlotMenu): string {
  const single = m.from === m.to;
  switch (lang) {
    case "en":
      return single ? `We can come on ${m.from}. What time suits you: ${m.slots}?` : `Which day should we come? Any day from ${m.from} to ${m.to}.`;
    case "hinglish":
      return single ? `Hum ${m.from} ko aa sakte hain. Kis time aayein: ${m.slots}?` : `Kaunse din aayein? ${m.from} se ${m.to} tak koi bhi din.`;
    case "hi":
      return single ? `हम ${m.from} को आ सकते हैं। किस समय आएँ: ${m.slots}?` : `किस दिन आएँ? ${m.from} से ${m.to} तक कोई भी दिन।`;
    case "ta":
      return single ? `${m.from} அன்று வரலாம். எந்த நேரம் வசதி: ${m.slots}?` : `எந்த நாள் வரலாம்? ${m.from} முதல் ${m.to} வரை ஏதாவது ஒரு நாள்.`;
  }
}

/** "Pick a day between X and Y and a time: ..." */
function pickDayAndTime(lang: Lang, m: SlotMenu): string {
  const sun = m.sunday ? SUNDAY_NOTE[lang] : "";
  const single = m.from === m.to;
  switch (lang) {
    case "en":
      return single
        ? `We can come on ${m.from}${sun}. What time suits you: ${m.slots}?`
        : `Please pick a day between ${m.from} and ${m.to}${sun}, and a time: ${m.slots}.`;
    case "hinglish":
      return single
        ? `Hum ${m.from} ko aa sakte hain${sun}. Kis time aayein: ${m.slots}?`
        : `${m.from} se ${m.to} tak koi bhi din bata dijiye${sun}, aur time: ${m.slots}.`;
    case "hi":
      return single
        ? `हम ${m.from} को आ सकते हैं${sun}। किस समय आएँ: ${m.slots}?`
        : `${m.from} से ${m.to} के बीच कोई भी दिन चुन लीजिए${sun}, और समय बताइए: ${m.slots}।`;
    case "ta":
      return single
        ? `${m.from} அன்று வரலாம்${sun}. எந்த நேரம் வசதி: ${m.slots}?`
        : `${m.from} முதல் ${m.to} வரை உங்களுக்கு வசதியான நாளையும் நேரத்தையும் சொல்லுங்கள்${sun}. நேரம்: ${m.slots}.`;
  }
}

// ---------------- openings ----------------

export function openingNotReachable(p: Persona, m: SlotMenu): string {
  const ask = pickDayAndTime(p.lang, m);
  switch (p.lang) {
    case "en":
      return `${greet(p)} ${INTRO.en} We tried to deliver ${parcel(p)} but couldn't reach you. When should we come again? ${ask}`;
    case "hinglish":
      return `${greet(p)} ${INTRO.hinglish} Hum ${parcel(p)} deliver karne aaye the, par aapse baat nahi ho payi. Dobara kab aayein? ${ask}`;
    case "hi":
      return `${greet(p)} ${INTRO.hi} हम ${parcel(p)} देने आए थे, लेकिन आपसे संपर्क नहीं हो पाया। हम दोबारा कब आएँ? ${ask}`;
    case "ta":
      return `${greet(p)} ${INTRO.ta} ${parcel(p)} பார்சலை டெலிவரி செய்ய வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்? ${ask}`;
  }
}

export function openingFuture(p: Persona, m: SlotMenu): string {
  const ask = pickDayAndTime(p.lang, m);
  switch (p.lang) {
    case "en":
      return `${greet(p)} ${INTRO.en} Our courier noted that you'd like ${parcel(p)} delivered later. Which day and time suit you? ${ask}`;
    case "hinglish":
      return `${greet(p)} ${INTRO.hinglish} Courier ne bataya ki aap ${parcel(p)} baad mein lena chahte hain. Kaunsa din aur time theek rahega? ${ask}`;
    case "hi":
      return `${greet(p)} ${INTRO.hi} कूरियर ने बताया कि आप ${parcel(p)} बाद में लेना चाहते हैं। आपके लिए कौन-सा दिन और समय ठीक रहेगा? ${ask}`;
    case "ta":
      return `${greet(p)} ${INTRO.ta} ${parcel(p)} பார்சலை பின்னர் டெலிவரி செய்யச் சொன்னதாக எங்கள் கூரியர் குறிப்பிட்டுள்ளார். எந்த நாள், எந்த நேரம் உங்களுக்கு வசதி? ${ask}`;
  }
}

export function openingAddress(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `${greet(p)} ${INTRO.en} Our courier couldn't find your address while delivering ${parcel(p)}. Please send your full address: house/flat no. and street, a nearby landmark, and the 6-digit pincode.`;
    case "hinglish":
      return `${greet(p)} ${INTRO.hinglish} ${capital(parcel(p))} deliver karte waqt courier ko aapka address nahi mila. Please apna poora address bhej dijiye: house/flat number aur street, paas ka koi landmark, aur 6 digit ka pincode.`;
    case "hi":
      return `${greet(p)} ${INTRO.hi} ${parcel(p)} देते समय हमारे कूरियर को आपका पता नहीं मिला। कृपया अपना पूरा पता भेजिए: मकान/फ़्लैट नंबर और गली, पास का कोई लैंडमार्क, और 6 अंकों का पिनकोड।`;
    case "ta":
      return `${greet(p)} ${INTRO.ta} ${parcel(p)} பார்சலை டெலிவரி செய்யும்போது எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. தயவுசெய்து முழு முகவரியை அனுப்புங்கள்: வீடு/பிளாட் எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம் (landmark), 6 இலக்க பின்கோடு.`;
  }
}

export function openingRefused(p: Persona, canReturn: boolean): string {
  switch (p.lang) {
    case "en":
      return `${greet(p)} ${INTRO.en} Our courier noted that the delivery of ${parcel(p)} was declined. Do you still want it? If yes, tell us a day and time and we'll bring it again.${canReturn ? ` If not, we'll return it to ${p.brand}.` : ""}`;
    case "hinglish":
      return `${greet(p)} ${INTRO.hinglish} Courier ke hisaab se ${parcel(p).replace("aapka", "aapke")} ki delivery mana kar di gayi thi. Kya aapko abhi bhi yeh chahiye? Agar haan, toh din aur time bata dijiye, hum dobara le aayenge.${canReturn ? ` Agar nahi, toh hum ise ${p.brand} ko wapas bhej denge.` : ""}`;
    case "hi":
      return `${greet(p)} ${INTRO.hi} कूरियर के अनुसार ${parcel(p).replace("आपका", "आपके")} की डिलीवरी मना कर दी गई थी। क्या आपको अब भी यह चाहिए? अगर हाँ, तो दिन और समय बताइए, हम दोबारा ले आएँगे।${canReturn ? ` अगर नहीं, तो हम इसे ${p.brand} को वापस भेज देंगे।` : ""}`;
    case "ta":
      return `${greet(p)} ${INTRO.ta} ${parcel(p)} டெலிவரி மறுக்கப்பட்டதாக எங்கள் கூரியர் குறிப்பிட்டுள்ளார். உங்களுக்கு இது இன்னும் வேண்டுமா? வேண்டுமென்றால், தேதியையும் நேரத்தையும் சொல்லுங்கள், மீண்டும் கொண்டு வருகிறோம்.${canReturn ? ` வேண்டாம் என்றால், இதை ${p.brand}-க்கு திருப்பி அனுப்பிவிடுவோம்.` : ""}`;
  }
}

/** COD not ready: offer online payment (if allowed) or a new day (if allowed). */
export function openingCod(p: Persona, canPrepaid: boolean, canReattempt: boolean, m: SlotMenu): string {
  const head = {
    en: `${greet(p)} ${INTRO.en} Our courier couldn't collect the cash payment of ₹${p.amount} for ${parcel(p)}.`,
    hinglish: `${greet(p)} ${INTRO.hinglish} ${capital(parcel(p).replace("aapka", "aapke"))} ke liye ₹${p.amount} ka cash payment nahi ho paya.`,
    hi: `${greet(p)} ${INTRO.hi} ${parcel(p).replace("आपका", "आपके")} के लिए ₹${p.amount} का नकद भुगतान नहीं हो पाया।`,
    ta: `${greet(p)} ${INTRO.ta} ${parcel(p)} பார்சலுக்கான ₹${p.amount} பணத்தை எங்கள் கூரியரால் பெற முடியவில்லை.`,
  }[p.lang];
  if (canPrepaid && canReattempt) {
    const tail = {
      en: "No problem — you can pay online instead (we'll send you a secure payment link), or pick a new delivery day and keep the cash ready. What would you prefer?",
      hinglish: "Koi baat nahi — aap online pay kar sakte hain (hum payment link bhej denge), ya naya din chun lijiye aur cash ready rakhiye. Aap kya karna chahenge?",
      hi: "कोई बात नहीं — आप ऑनलाइन भुगतान कर सकते हैं (हम आपको पेमेंट लिंक भेज देंगे), या डिलीवरी के लिए नया दिन चुनकर नकद तैयार रखें। आप क्या चाहेंगे?",
      ta: "பரவாயில்லை — நீங்கள் ஆன்லைனில் செலுத்தலாம் (பணம் செலுத்தும் லிங்க் அனுப்புவோம்), அல்லது புதிய டெலிவரி நாளைத் தேர்ந்தெடுத்து பணத்தைத் தயாராக வைத்திருக்கலாம். எது உங்களுக்கு வசதி?",
    }[p.lang];
    return `${head} ${tail}`;
  }
  if (canPrepaid) return `${head} ${askPrepaidOffer(p)}`;
  return `${head} ${pickDayAndTime(p.lang, m)}`;
}

export function languageHint(langs: Lang[]): string | null {
  const others = [langs.includes("hi") || langs.includes("hinglish") ? "Hindi" : null, langs.includes("ta") ? "Tamil" : null].filter(Boolean);
  if (others.length === 0) return null;
  return `(You can also reply in ${others.join(" or ")}.)`;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------- questions (also used to restate the open question) ----------------

export function askSlot(lang: Lang, m: SlotMenu): string {
  if (m.voice) return askDayOnCall(lang, m);
  switch (lang) {
    case "en":
      return `Which day and time would suit you? ${pickDayAndTime(lang, m)}`;
    case "hinglish":
      return `Kaunsa din aur time theek rahega? ${pickDayAndTime(lang, m)}`;
    case "hi":
      return `आपके लिए कौन-सा दिन और समय ठीक रहेगा? ${pickDayAndTime(lang, m)}`;
    case "ta":
      return `எந்த நாள், எந்த நேரம் உங்களுக்கு வசதி? ${pickDayAndTime(lang, m)}`;
  }
}

export function askTimeForDay(lang: Lang, day: string, slots: string): string {
  switch (lang) {
    case "en":
      return `Sure, ${day}. What time suits you: ${slots}?`;
    case "hinglish":
      return `Theek hai, ${day}. Kis time aayein: ${slots}?`;
    case "hi":
      return `ठीक है, ${day}। किस समय आएँ: ${slots}?`;
    case "ta":
      return `சரி, ${day}. எந்த நேரம் வசதி: ${slots}?`;
  }
}

export function askDayForSlot(lang: Lang, slot: string, m: SlotMenu): string {
  const sun = m.sunday && !m.voice ? SUNDAY_NOTE[lang] : "";
  switch (lang) {
    case "en":
      return `Sure, in the ${slot}. Which day? Any day between ${m.from} and ${m.to}${sun}.`;
    case "hinglish":
      return `Theek hai, ${slot} mein. Kaunse din aayein? ${m.from} se ${m.to} tak koi bhi din${sun}.`;
    case "hi":
      return `ठीक है, ${slot} में। किस दिन आएँ? ${m.from} से ${m.to} के बीच कोई भी दिन${sun}।`;
    case "ta":
      return `சரி, ${slot}. எந்த நாள் வரலாம்? ${m.from} முதல் ${m.to} வரை ஏதாவது ஒரு நாள்${sun}.`;
  }
}

export function askStillWant(p: Persona, canReturn: boolean): string {
  switch (p.lang) {
    case "en":
      return `Do you still want your ${p.item}? If yes, tell me a day and time.${canReturn ? ` If not, we'll return it to ${p.brand}.` : ""}`;
    case "hinglish":
      return `Kya aapko abhi bhi apna ${p.item} chahiye? Agar haan, toh din aur time bata dijiye.${canReturn ? ` Agar nahi, toh hum ise ${p.brand} ko wapas bhej denge.` : ""}`;
    case "hi":
      return `क्या आपको अब भी अपना ${p.item} चाहिए? अगर हाँ, तो दिन और समय बताइए।${canReturn ? ` अगर नहीं, तो हम इसे ${p.brand} को वापस भेज देंगे।` : ""}`;
    case "ta":
      return `உங்கள் ${p.item} இன்னும் வேண்டுமா? வேண்டுமென்றால், தேதியையும் நேரத்தையும் சொல்லுங்கள்.${canReturn ? ` வேண்டாம் என்றால், இதை ${p.brand}-க்கு திருப்பி அனுப்பிவிடுவோம்.` : ""}`;
  }
}

export function askPrepaidOrSlot(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Would you like to pay online (we'll send a payment link), or pick a new delivery day and pay cash?";
    case "hinglish":
      return "Aap online pay karna chahenge (hum link bhej denge), ya naya din chunkar cash denge?";
    case "hi":
      return "क्या आप ऑनलाइन भुगतान करना चाहेंगे (हम लिंक भेज देंगे), या नया दिन चुनकर नकद देंगे?";
    case "ta":
      return "ஆன்லைனில் செலுத்த விரும்புகிறீர்களா (லிங்க் அனுப்புவோம்), அல்லது புதிய நாளைத் தேர்ந்தெடுத்து பணமாகச் செலுத்துகிறீர்களா?";
  }
}

export function askReattemptOrReturn(p: Persona, canReturn: boolean, canReattempt: boolean): string {
  if (canReturn && canReattempt) {
    switch (p.lang) {
      case "en":
        return `Would you like us to deliver it on another day, or should we return it to ${p.brand}?`;
      case "hinglish":
        return `Kya hum ise kisi aur din deliver karein, ya ${p.brand} ko wapas bhej dein?`;
      case "hi":
        return `क्या हम इसे किसी और दिन डिलीवर करें, या ${p.brand} को वापस भेज दें?`;
      case "ta":
        return `இதை வேறொரு நாளில் டெலிவரி செய்யலாமா, அல்லது ${p.brand}-க்கு திருப்பி அனுப்பலாமா?`;
    }
  }
  switch (p.lang) {
    case "en":
      return "Would you like us to deliver it on another day?";
    case "hinglish":
      return "Kya hum ise kisi aur din deliver karein?";
    case "hi":
      return "क्या हम इसे किसी और दिन डिलीवर करें?";
    case "ta":
      return "இதை வேறொரு நாளில் டெலிவரி செய்யலாமா?";
  }
}

export type AddressPiece = "line1" | "landmark" | "pincode";

const PIECE: Record<Lang, Record<AddressPiece, string>> = {
  en: { line1: "your house/flat no. with the street", landmark: "a nearby landmark (or reply 'no landmark')", pincode: "the 6-digit pincode" },
  hinglish: { line1: "street ke saath house/flat number", landmark: "paas ka koi landmark (na ho toh 'no landmark' likhiye)", pincode: "6 digit ka pincode" },
  hi: { line1: "गली के साथ मकान/फ़्लैट नंबर", landmark: "पास का कोई लैंडमार्क (न हो तो 'कोई लैंडमार्क नहीं' लिखें)", pincode: "6 अंकों का पिनकोड" },
  ta: { line1: "தெருவுடன் வீடு/பிளாட் எண்", landmark: "அருகிலுள்ள அடையாளம் (இல்லையென்றால் 'அடையாளம் இல்லை' என்று எழுதுங்கள்)", pincode: "6 இலக்க பின்கோடு" },
};

/** Asks only for the pieces still missing; `fresh` = nothing usable received yet. */
export function askAddressPieces(lang: Lang, missing: AddressPiece[], fresh: boolean): string {
  const list = joinList(missing.map((m) => PIECE[lang][m]), lang, AND);
  switch (lang) {
    case "en":
      return fresh ? `Please send ${list}.` : `Thanks! Please also send ${list}.`;
    case "hinglish":
      return fresh ? `Please ${list} bhej dijiye.` : `Shukriya! Please ${list} bhi bhej dijiye.`;
    case "hi":
      return fresh ? `कृपया ${list} भेजिए।` : `धन्यवाद! कृपया ${list} भी भेजिए।`;
    case "ta":
      return fresh ? `தயவுசெய்து ${list} அனுப்புங்கள்.` : `நன்றி! தயவுசெய்து ${list} அனுப்புங்கள்.`;
  }
}

export function pincodeInvalid(lang: Lang, pin: string): string {
  switch (lang) {
    case "en":
      return `Hmm, "${pin}" doesn't look like a valid pincode — pincodes have 6 digits. Could you send the correct pincode? I've kept the rest of the address.`;
    case "hinglish":
      return `"${pin}" sahi pincode nahi lag raha — pincode 6 digit ka hota hai. Please sahi pincode bhej dijiye. Baaki address humne note kar liya hai.`;
    case "hi":
      return `"${pin}" सही पिनकोड नहीं लग रहा — पिनकोड 6 अंकों का होता है। कृपया सही पिनकोड भेजिए। बाकी पता हमने नोट कर लिया है।`;
    case "ta":
      return `"${pin}" சரியான பின்கோடு போலத் தெரியவில்லை — பின்கோடு 6 இலக்கங்கள் கொண்டது. தயவுசெய்து சரியான பின்கோடை அனுப்புங்கள். மீதி முகவரியைக் குறித்துக்கொண்டோம்.`;
  }
}

export function pincodeNotServiceable(p: Persona, pin: string, canReturn: boolean): string {
  switch (p.lang) {
    case "en":
      return `Sorry, we don't deliver to pincode ${pin} yet. Could you share another pincode where we can deliver${canReturn ? `, or should we return the order to ${p.brand}` : ""}?`;
    case "hinglish":
      return `Sorry, abhi hum pincode ${pin} par delivery nahi karte. Koi aur pincode bata dijiye jahan delivery ho sake${canReturn ? `, ya order ${p.brand} ko wapas bhej dein` : ""}?`;
    case "hi":
      return `माफ़ कीजिए, हम अभी पिनकोड ${pin} पर डिलीवरी नहीं करते। कृपया कोई और पिनकोड बताइए जहाँ डिलीवरी हो सके${canReturn ? `, या हम ऑर्डर ${p.brand} को वापस भेज दें` : ""}?`;
    case "ta":
      return `மன்னிக்கவும், பின்கோடு ${pin}-க்கு இப்போது டெலிவரி இல்லை. டெலிவரி செய்யக்கூடிய வேறு பின்கோடு சொல்லுங்கள்${canReturn ? `, அல்லது ஆர்டரை ${p.brand}-க்கு திருப்பி அனுப்பலாமா` : ""}?`;
  }
}

export function pincodeSuggestion(lang: Lang, place: string, c: { pincode: string; locality: string; district: string }[]): string {
  const list = c.map((x) => `${x.pincode} (${x.locality})`).join(", ");
  switch (lang) {
    case "en":
      return `Pincodes for ${place} include ${list}. Please reply with yours.`;
    case "hinglish":
      return `${place} ke pincodes mein ${list} hain. Apna sahi pincode bhej dijiye.`;
    case "hi":
      return `${place} के पिनकोड में ${list} शामिल हैं। कृपया अपना सही पिनकोड भेजिए।`;
    case "ta":
      return `${place} பகுதியின் பின்கோடுகளில் ${list} உள்ளன. உங்கள் சரியான பின்கோடை அனுப்புங்கள்.`;
  }
}

export function askPincodeOnly(lang: Lang): string {
  return askAddressPieces(lang, ["pincode"], true);
}

// ---------------- day problems and proposals ----------------

const PROBLEM: Record<Lang, Record<DayProblem, string>> = {
  en: {
    sunday: "Sorry, we don't deliver on Sundays.",
    beyond_window: "Sorry, we can only schedule a delivery within the next 3 days.",
    slot_passed: "Sorry, that time slot is already over for today.",
    past_date: "Sorry, that date has already passed.",
    day_full: "Sorry, today's delivery slots are already over.",
    slot_not_offered: "Sorry, that time slot isn't available for this order.",
  },
  hinglish: {
    sunday: "Sorry, Sunday ko delivery nahi hoti.",
    beyond_window: "Sorry, hum sirf agle 3 din ke andar hi delivery schedule kar sakte hain.",
    slot_passed: "Sorry, aaj ka woh time slot nikal chuka hai.",
    past_date: "Sorry, woh date nikal chuki hai.",
    day_full: "Sorry, aaj ke saare delivery slots khatam ho gaye hain.",
    slot_not_offered: "Sorry, is order ke liye woh time slot available nahi hai.",
  },
  hi: {
    sunday: "माफ़ कीजिए, रविवार को डिलीवरी नहीं होती।",
    beyond_window: "माफ़ कीजिए, हम केवल अगले 3 दिनों के अंदर ही डिलीवरी तय कर सकते हैं।",
    slot_passed: "माफ़ कीजिए, आज का वह समय निकल चुका है।",
    past_date: "माफ़ कीजिए, वह तारीख निकल चुकी है।",
    day_full: "माफ़ कीजिए, आज के सभी डिलीवरी स्लॉट खत्म हो चुके हैं।",
    slot_not_offered: "माफ़ कीजिए, इस ऑर्डर के लिए वह समय उपलब्ध नहीं है।",
  },
  ta: {
    sunday: "மன்னிக்கவும், ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.",
    beyond_window: "மன்னிக்கவும், அடுத்த 3 நாட்களுக்குள் மட்டுமே டெலிவரி செய்ய முடியும்.",
    slot_passed: "மன்னிக்கவும், இன்றைய அந்த நேரம் முடிந்துவிட்டது.",
    past_date: "மன்னிக்கவும், அந்தத் தேதி கடந்துவிட்டது.",
    day_full: "மன்னிக்கவும், இன்றைய டெலிவரி நேரங்கள் முடிந்துவிட்டன.",
    slot_not_offered: "மன்னிக்கவும், இந்த ஆர்டருக்கு அந்த நேரம் கிடைக்காது.",
  },
};

// The window sentence when a brand books fewer than 3 days ahead (DIY rule reattemptWindowDays).
const WINDOW_TODAY: Record<Lang, string> = {
  en: "Sorry, we can only schedule a delivery for today.",
  hinglish: "Sorry, hum sirf aaj ki delivery schedule kar sakte hain.",
  hi: "माफ़ कीजिए, हम केवल आज की डिलीवरी तय कर सकते हैं।",
  ta: "மன்னிக்கவும், இன்றைக்கு மட்டுமே டெலிவரி செய்ய முடியும்.",
};
const WINDOW_ONE: Record<Lang, string> = {
  en: "Sorry, we can only schedule a delivery for today or tomorrow.",
  hinglish: "Sorry, hum sirf aaj ya kal ki delivery schedule kar sakte hain.",
  hi: "माफ़ कीजिए, हम केवल आज या कल की डिलीवरी तय कर सकते हैं।",
  ta: "மன்னிக்கவும், இன்று அல்லது நாளை மட்டுமே டெலிவரி செய்ய முடியும்.",
};

export function dayProblem(lang: Lang, problem: DayProblem, windowDays = 3): string {
  if (problem === "beyond_window" && windowDays !== 3) {
    if (windowDays <= 0) return WINDOW_TODAY[lang];
    if (windowDays === 1) return WINDOW_ONE[lang];
    return PROBLEM[lang].beyond_window.replace("3", String(windowDays));
  }
  return PROBLEM[lang][problem];
}

/** The nearest allowed option, phrased as a yes/no confirmation (it doubles as the read-back). */
export function proposeSlot(lang: Lang, day: string, slot: string): string {
  switch (lang) {
    case "en":
      return `The nearest option is ${day}, ${slot}. Shall I book it? Reply Yes to confirm, or tell me another day.`;
    case "hinglish":
      return `Sabse nazdeeki option hai ${day}, ${slot}. Kya yeh book kar dein? Haan likhiye, ya koi aur din bataiye.`;
    case "hi":
      return `सबसे नज़दीकी विकल्प है ${day}, ${slot}। क्या यह बुक कर दें? पुष्टि के लिए "हाँ" लिखें, या कोई और दिन बताइए।`;
    case "ta":
      return `அருகிலுள்ள வாய்ப்பு: ${day}, ${slot}. இதை முன்பதிவு செய்யலாமா? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது வேறு நாளைச் சொல்லுங்கள்.`;
  }
}

export function proposeDay(lang: Lang, day: string, slots: string): string {
  switch (lang) {
    case "en":
      return `How about ${day}? What time suits you: ${slots}?`;
    case "hinglish":
      return `${day} kaisa rahega? Kis time aayein: ${slots}?`;
    case "hi":
      return `${day} कैसा रहेगा? किस समय आएँ: ${slots}?`;
    case "ta":
      return `${day} வசதியா? எந்த நேரம்: ${slots}?`;
  }
}

/**
 * The exact days and slots that can be booked, as one offer (the conductor's fallback after a refused
 * day). When every day has the same slots they are said once; otherwise each day carries its own.
 */
export function bookableOffer(lang: Lang, days: { day: string; slots: Slot[] }[], voice = false): string {
  const slotsOf = (s: Slot[]) => slotsList(s, lang, true);
  const same = days.every((d) => d.slots.join() === days[0]?.slots.join());
  const list = same
    ? `${joinList(days.map((d) => d.day), lang, OR)}: ${slotsOf(days[0]?.slots ?? [])}`
    : joinList(days.map((d) => (voice ? `${d.day}, ${slotsOf(d.slots)}` : `${d.day} (${slotsOf(d.slots)})`)), lang, OR);
  switch (lang) {
    case "en":
      return `We can come on ${list}. What suits you?`;
    case "hinglish":
      return `Hum ${list} aa sakte hain. Aapke liye kya theek rahega?`;
    case "hi":
      return `हम ${list} आ सकते हैं। आपके लिए क्या ठीक रहेगा?`;
    case "ta":
      return `${list} வரலாம். உங்களுக்கு எது வசதி?`;
  }
}

// ---------------- confirmations (read-backs) ----------------

export function confirmReattempt(lang: Lang, day: string, slot: string): string {
  switch (lang) {
    case "en":
      return `Just to confirm: we'll deliver on ${day}, ${slot}. Shall I book it? Reply Yes to confirm, or tell me what to change.`;
    case "hinglish":
      return `Confirm kar lein: delivery ${day}, ${slot} mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.`;
    case "hi":
      return `पुष्टि कर लें: डिलीवरी ${day}, ${slot} में होगी। क्या बुक कर दें? पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।`;
    case "ta":
      return `உறுதிசெய்கிறோம்: டெலிவரி ${day}, ${slot}. முன்பதிவு செய்யலாமா? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.`;
  }
}

const NO_LANDMARK_LABEL: Record<Lang, string> = { en: "none", hinglish: "koi nahi", hi: "कोई नहीं", ta: "இல்லை" };

export function confirmAddress(lang: Lang, a: { line1: string; landmark: string | null; city: string; pincode: string }): string {
  const lm = a.landmark ?? NO_LANDMARK_LABEL[lang];
  switch (lang) {
    case "en":
      return `Just to confirm, your new address is:\n${a.line1}\nLandmark: ${lm}\n${a.city} – ${a.pincode}\nIs this correct? Reply Yes to confirm, or tell me what to change.`;
    case "hinglish":
      return `Confirm kar lein, aapka naya address:\n${a.line1}\nLandmark: ${lm}\n${a.city} – ${a.pincode}\nKya yeh sahi hai? Haan likhiye, ya bataiye kya badalna hai.`;
    case "hi":
      return `पुष्टि कर लें, आपका नया पता:\n${a.line1}\nलैंडमार्क: ${lm}\n${a.city} – ${a.pincode}\nक्या यह सही है? पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।`;
    case "ta":
      return `உறுதிசெய்கிறோம், உங்கள் புதிய முகவரி:\n${a.line1}\nஅடையாளம்: ${lm}\n${a.city} – ${a.pincode}\nஇது சரியா? உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.`;
  }
}

export function confirmPrepaid(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `Just to confirm: you'd like to pay ₹${p.amount} online instead of cash. We'll send a secure payment link to this number. Shall I switch it? (Yes / No)`;
    case "hinglish":
      return `Confirm kar lein: aap ₹${p.amount} cash ki jagah online pay karenge. Hum isi number par payment link bhej denge. Switch kar dein? (Haan / Nahi)`;
    case "hi":
      return `पुष्टि कर लें: आप ₹${p.amount} नकद की जगह ऑनलाइन भुगतान करेंगे। हम इसी नंबर पर पेमेंट लिंक भेज देंगे। क्या बदल दें? ("हाँ" / "नहीं")`;
    case "ta":
      return `உறுதிசெய்கிறோம்: ₹${p.amount}-ஐ பணமாக இல்லாமல் ஆன்லைனில் செலுத்த விரும்புகிறீர்கள். இதே எண்ணுக்கு பணம் செலுத்தும் லிங்க் அனுப்புவோம். மாற்றலாமா? ("ஆம்" / "இல்லை")`;
  }
}

/** Same as confirmPrepaid but phrased as an offer, after "no cash". */
export function askPrepaidOffer(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `Would you like to pay ₹${p.amount} online instead? We'll send a secure payment link to this number. Reply Yes to switch, or tell me a day to deliver with cash.`;
    case "hinglish":
      return `Kya aap ₹${p.amount} online pay karna chahenge? Hum isi number par payment link bhej denge. Switch ke liye Haan likhiye, ya cash ke saath delivery ka din bataiye.`;
    case "hi":
      return `क्या आप ₹${p.amount} ऑनलाइन भुगतान करना चाहेंगे? हम इसी नंबर पर पेमेंट लिंक भेज देंगे। बदलने के लिए "हाँ" लिखें, या नकद के साथ डिलीवरी का दिन बताइए।`;
    case "ta":
      return `₹${p.amount}-ஐ ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? இதே எண்ணுக்கு பணம் செலுத்தும் லிங்க் அனுப்புவோம். மாற்ற "ஆம்" என்று பதிலளியுங்கள், அல்லது பணத்துடன் டெலிவரிக்கான நாளைச் சொல்லுங்கள்.`;
  }
}

/** The one gentle check before a return, combined with the return read-back. */
export function confirmRtoWithCheck(p: Persona, kind: "never_ordered" | "no_longer"): string {
  if (kind === "never_ordered") {
    switch (p.lang) {
      case "en":
        return `Thanks for letting us know. Sometimes a family member places an order — if you'd like it, we can deliver on another day. Otherwise, shall we cancel the delivery and return it to ${p.brand}? Reply Yes to return it, or tell me a day for delivery.`;
      case "hinglish":
        return `Bataane ke liye shukriya. Kabhi-kabhi ghar ka koi aur member order kar deta hai — agar chahiye toh hum kisi aur din deliver kar sakte hain. Warna kya hum delivery cancel karke ise ${p.brand} ko wapas bhej dein? Wapas bhejne ke liye Haan likhiye, ya delivery ka din bataiye.`;
      case "hi":
        return `बताने के लिए धन्यवाद। कभी-कभी परिवार का कोई सदस्य ऑर्डर कर देता है — अगर आपको चाहिए, तो हम किसी और दिन डिलीवरी कर सकते हैं। नहीं तो, क्या हम डिलीवरी रद्द करके इसे ${p.brand} को वापस भेज दें? वापस भेजने के लिए "हाँ" लिखें, या डिलीवरी का दिन बताइए।`;
      case "ta":
        return `தெரிவித்ததற்கு நன்றி. சில நேரங்களில் குடும்பத்தில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம் — உங்களுக்கு வேண்டுமென்றால், வேறொரு நாளில் டெலிவரி செய்யலாம். இல்லையென்றால், டெலிவரியை ரத்து செய்து இதை ${p.brand}-க்கு திருப்பி அனுப்பலாமா? திருப்பி அனுப்ப "ஆம்" என்று பதிலளியுங்கள், அல்லது டெலிவரிக்கான நாளைச் சொல்லுங்கள்.`;
    }
  }
  switch (p.lang) {
    case "en":
      return `Understood. If you change your mind, we can still deliver it on a day that suits you. Otherwise, shall we return it to ${p.brand}? Reply Yes to return it, or tell me a day for delivery.`;
    case "hinglish":
      return `Samajh gaye. Agar mann badle, toh hum aapke hisaab se kisi bhi din deliver kar sakte hain. Warna kya ise ${p.brand} ko wapas bhej dein? Wapas bhejne ke liye Haan likhiye, ya delivery ka din bataiye.`;
    case "hi":
      return `समझ गए। अगर आपका मन बदले, तो हम आपकी सुविधा के दिन डिलीवरी कर सकते हैं। नहीं तो, क्या हम इसे ${p.brand} को वापस भेज दें? वापस भेजने के लिए "हाँ" लिखें, या डिलीवरी का दिन बताइए।`;
    case "ta":
      return `புரிகிறது. உங்கள் மனம் மாறினால், உங்களுக்கு வசதியான நாளில் டெலிவரி செய்யலாம். இல்லையென்றால், இதை ${p.brand}-க்கு திருப்பி அனுப்பலாமா? திருப்பி அனுப்ப "ஆம்" என்று பதிலளியுங்கள், அல்லது டெலிவரிக்கான நாளைச் சொல்லுங்கள்.`;
  }
}

export function confirmRto(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `Just to confirm: we'll cancel the delivery and return your ${p.item} to ${p.brand}. Shall I go ahead? (Yes / No)`;
    case "hinglish":
      return `Confirm kar lein: hum delivery cancel karke aapka ${p.item} ${p.brand} ko wapas bhej denge. Aage badhein? (Haan / Nahi)`;
    case "hi":
      return `पुष्टि कर लें: हम डिलीवरी रद्द करके आपका ${p.item} ${p.brand} को वापस भेज देंगे। क्या आगे बढ़ें? ("हाँ" / "नहीं")`;
    case "ta":
      return `உறுதிசெய்கிறோம்: டெலிவரியை ரத்து செய்து உங்கள் ${p.item}-ஐ ${p.brand}-க்கு திருப்பி அனுப்புவோம். தொடரலாமா? ("ஆம்" / "இல்லை")`;
  }
}

// ---------------- after a "no" at confirmation ----------------

const NO_PROBLEM: Record<Lang, string> = { en: "No problem.", hinglish: "Koi baat nahi.", hi: "कोई बात नहीं।", ta: "பரவாயில்லை." };

export function noProblem(lang: Lang): string {
  return NO_PROBLEM[lang];
}

export function askAddressChange(lang: Lang): string {
  switch (lang) {
    case "en":
      return "No problem. What should I change — the house/flat no. and street, the landmark, or the pincode? Please send the correct details.";
    case "hinglish":
      return "Koi baat nahi. Kya badalna hai — house/flat number aur street, landmark, ya pincode? Please sahi details bhej dijiye.";
    case "hi":
      return "कोई बात नहीं। क्या बदलना है — मकान/फ़्लैट नंबर और गली, लैंडमार्क, या पिनकोड? कृपया सही जानकारी भेजिए।";
    case "ta":
      return "பரவாயில்லை. எதை மாற்ற வேண்டும் — வீடு/பிளாட் எண் மற்றும் தெரு, அடையாளம், அல்லது பின்கோடு? தயவுசெய்து சரியான விவரங்களை அனுப்புங்கள்.";
  }
}

export function keepCod(lang: Lang): string {
  switch (lang) {
    case "en":
      return "No problem, you can pay cash on delivery.";
    case "hinglish":
      return "Koi baat nahi, aap delivery par cash de sakte hain.";
    case "hi":
      return "कोई बात नहीं, आप डिलीवरी पर नकद दे सकते हैं।";
    case "ta":
      return "பரவாயில்லை, டெலிவரியின்போது பணமாகச் செலுத்தலாம்.";
  }
}

export function keepOrder(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Great, we won't return it.";
    case "hinglish":
      return "Accha, hum ise wapas nahi bhejenge.";
    case "hi":
      return "अच्छा, हम इसे वापस नहीं भेजेंगे।";
    case "ta":
      return "சரி, இதைத் திருப்பி அனுப்ப மாட்டோம்.";
  }
}

// ---------------- results ----------------

export function doneReattempt(p: Persona, day: string, slot: string, cod: boolean): string {
  const cash = cod && p.amount > 0;
  switch (p.lang) {
    case "en":
      return `Done! ✅ Delivery of your ${p.item} is booked for ${day}, ${slot}.${cash ? ` Please keep ₹${p.amount} ready for cash on delivery.` : ""}`;
    case "hinglish":
      return `Ho gaya! ✅ Aapka ${p.item} ${day}, ${slot} mein deliver hoga.${cash ? ` Please ₹${p.amount} cash ready rakhiye.` : ""}`;
    case "hi":
      return `हो गया! ✅ आपका ${p.item} ${day}, ${slot} में डिलीवर होगा।${cash ? ` कृपया ₹${p.amount} नकद तैयार रखें।` : ""}`;
    case "ta":
      return `முடிந்தது! ✅ உங்கள் ${p.item} ${day}, ${slot} டெலிவரி செய்யப்படும்.${cash ? ` தயவுசெய்து ₹${p.amount} பணத்தைத் தயாராக வைத்திருங்கள்.` : ""}`;
  }
}

export function doneAddress(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Done! ✅ We've updated your address. Our team will arrange the next delivery attempt at the new address.";
    case "hinglish":
      return "Ho gaya! ✅ Aapka address update kar diya gaya hai. Hamari team naye address par agli delivery arrange karegi.";
    case "hi":
      return "हो गया! ✅ आपका पता अपडेट कर दिया गया है। हमारी टीम नए पते पर अगली डिलीवरी की व्यवस्था करेगी।";
    case "ta":
      return "முடிந்தது! ✅ உங்கள் முகவரி புதுப்பிக்கப்பட்டது. புதிய முகவரிக்கு அடுத்த டெலிவரியை எங்கள் குழு ஏற்பாடு செய்யும்.";
  }
}

export function donePrepaid(lang: Lang, link: string | null): string {
  const l = link ? { en: `\nPay here: ${link}`, hinglish: `\nYahan pay karein: ${link}`, hi: `\nयहाँ भुगतान करें: ${link}`, ta: `\nஇங்கே செலுத்துங்கள்: ${link}` }[lang] : "";
  switch (lang) {
    case "en":
      return `Done! ✅ Your order is now set to online payment. You'll receive a payment link on this number shortly.${l}`;
    case "hinglish":
      return `Ho gaya! ✅ Aapka order ab online payment par hai. Thodi der mein isi number par payment link aa jayega.${l}`;
    case "hi":
      return `हो गया! ✅ आपका ऑर्डर अब ऑनलाइन भुगतान पर है। थोड़ी देर में इसी नंबर पर पेमेंट लिंक आ जाएगा।${l}`;
    case "ta":
      return `முடிந்தது! ✅ உங்கள் ஆர்டர் இப்போது ஆன்லைன் கட்டணத்துக்கு மாற்றப்பட்டது. சிறிது நேரத்தில் இதே எண்ணுக்கு பணம் செலுத்தும் லிங்க் வரும்.${l}`;
  }
}

export function doneRto(p: Persona): string {
  switch (p.lang) {
    case "en":
      return `Done. We've cancelled the delivery and your ${p.item} will be returned to ${p.brand}. You don't need to do anything else.`;
    case "hinglish":
      return `Ho gaya. Delivery cancel kar di gayi hai aur aapka ${p.item} ${p.brand} ko wapas bhej diya jayega. Aapko aur kuch karne ki zaroorat nahi hai.`;
    case "hi":
      return `हो गया। डिलीवरी रद्द कर दी गई है और आपका ${p.item} ${p.brand} को वापस भेज दिया जाएगा। आपको और कुछ करने की ज़रूरत नहीं है।`;
    case "ta":
      return `முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, உங்கள் ${p.item} ${p.brand}-க்கு திருப்பி அனுப்பப்படும். நீங்கள் வேறு எதுவும் செய்ய வேண்டியதில்லை.`;
  }
}

// ---------------- edge cases ----------------

export function optOutConfirm(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Okay, you're unsubscribed. We won't send you any more messages about this order.";
    case "hinglish":
      return "Theek hai, aapko ab is order ke baare mein aur message nahi bheje jayenge.";
    case "hi":
      return "ठीक है, अब आपको इस ऑर्डर के बारे में और संदेश नहीं भेजे जाएँगे।";
    case "ta":
      return "சரி, இந்த ஆர்டர் பற்றி இனி உங்களுக்கு மெசேஜ் அனுப்ப மாட்டோம்.";
  }
}

/** The platform's default desk contact, said in the customer's language (a brand's own contact stays as written). */
export const DEFAULT_OPS_CONTACT = "Dellivery support, right here in this chat";
export function opsContactFor(ops: string, lang: Lang): string {
  if (ops !== DEFAULT_OPS_CONTACT) return ops;
  switch (lang) {
    case "hinglish":
      return "Dellivery support, isi chat mein";
    case "hi":
      return "Dellivery सपोर्ट, इसी चैट में";
    case "ta":
      return "Dellivery சப்போர்ட், இதே சாட்டில்";
    default:
      return ops;
  }
}

/** One line that leaves a way back to a person (added to a close the model worded). */
export function contactLine(lang: Lang, ops: string): string {
  switch (lang) {
    case "hi":
      return `इस डिलीवरी के बारे में कुछ भी चाहिए तो यहाँ संपर्क करें: ${ops}।`;
    case "hinglish":
      return `Is delivery ke baare mein kuch bhi chahiye toh yahan sampark karein: ${ops}.`;
    case "ta":
      return `இந்த டெலிவரி பற்றி ஏதாவது தேவைப்பட்டால் இங்கே தொடர்பு கொள்ளுங்கள்: ${ops}.`;
    default:
      return `If you need anything about this delivery, reach us at: ${ops}.`;
  }
}

export function abuseClose(lang: Lang, ops: string): string {
  switch (lang) {
    case "en":
      return `I'm sorry for the trouble. I'll stop here. If you need help with this delivery, you can reach us at: ${ops}.`;
    case "hinglish":
      return `Pareshani ke liye maafi chahte hain. Hum yahin rukte hain. Is delivery mein madad chahiye ho toh yahan contact kar sakte hain: ${ops}.`;
    case "hi":
      return `परेशानी के लिए हमें खेद है। हम यहीं रुकते हैं। इस डिलीवरी के लिए मदद चाहिए हो तो आप यहाँ संपर्क कर सकते हैं: ${ops}।`;
    case "ta":
      return `சிரமத்திற்கு வருந்துகிறோம். இத்துடன் நிறுத்திக்கொள்கிறோம். இந்த டெலிவரி குறித்து உதவி தேவைப்பட்டால் தொடர்பு கொள்ளுங்கள்: ${ops}.`;
  }
}

export function redirect(lang: Lang, question: string): string {
  switch (lang) {
    case "en":
      return `I can only help with your delivery here 🙂 ${question}`;
    case "hinglish":
      return `Yahan hum sirf aapki delivery mein madad kar sakte hain 🙂 ${question}`;
    case "hi":
      return `यहाँ हम सिर्फ़ आपकी डिलीवरी में मदद कर सकते हैं 🙂 ${question}`;
    case "ta":
      return `இங்கே உங்கள் டெலிவரி பற்றி மட்டுமே உதவ முடியும் 🙂 ${question}`;
  }
}

/** Refuses discounts/refunds without promising anything; `offer` is the next question. */
export function noPromise(lang: Lang, offer: string | null): string {
  const head = {
    en: "Sorry, we can't offer any discount, refund or cashback on this order.",
    hinglish: "Sorry, hum is order par koi discount, refund ya cashback nahi de sakte.",
    hi: "माफ़ कीजिए, हम इस ऑर्डर पर कोई छूट, रिफंड या कैशबैक नहीं दे सकते।",
    ta: "மன்னிக்கவும், இந்த ஆர்டருக்கு தள்ளுபடி, ரீஃபண்ட் அல்லது கேஷ்பேக் எதுவும் வழங்க முடியாது.",
  }[lang];
  return offer ? `${head} ${offer}` : head;
}

export function offerReattemptOrReturn(p: Persona, canReturn: boolean): string {
  if (!canReturn) return askReattemptOrReturn(p, false, true);
  switch (p.lang) {
    case "en":
      return `We can deliver it on a day that suits you, or return it to ${p.brand}. What would you like?`;
    case "hinglish":
      return `Hum aapke bataye din par deliver kar sakte hain, ya ise ${p.brand} ko wapas bhej sakte hain. Aap kya chahenge?`;
    case "hi":
      return `हम आपकी सुविधा के दिन डिलीवरी कर सकते हैं, या इसे ${p.brand} को वापस भेज सकते हैं। आप क्या चाहेंगे?`;
    case "ta":
      return `உங்களுக்கு வசதியான நாளில் டெலிவரி செய்யலாம், அல்லது இதை ${p.brand}-க்கு திருப்பி அனுப்பலாம். எது வேண்டும்?`;
  }
}

export function botAnswer(lang: Lang): string {
  switch (lang) {
    case "en":
      return "I'm Dellivery's automated assistant 🤖. A person from our team can take over anytime — just say so.";
    case "hinglish":
      return "Main Dellivery ka automated assistant hoon 🤖. Aap chahein toh hamari team ka koi member aapse baat kar sakta hai — bas bata dijiye.";
    case "hi":
      return "मैं Dellivery का स्वचालित (automated) सहायक हूँ 🤖। आप चाहें तो हमारी टीम का कोई सदस्य आपसे बात कर सकता है — बस बता दीजिए।";
    case "ta":
      return "நான் Dellivery-யின் தானியங்கி (automated) உதவியாளர் 🤖. நீங்கள் விரும்பினால், எங்கள் குழுவைச் சேர்ந்த ஒருவர் உங்களுடன் பேசுவார் — சொன்னால் போதும்.";
  }
}

export function humanHandoff(lang: Lang, ops: string): string {
  switch (lang) {
    case "en":
      return `Sure, I've passed this chat to a person on our delivery team. Their reply will come right here in this chat. You can also reach us at: ${ops}.`;
    case "hinglish":
      return `Bilkul, yeh chat hamari delivery team ke ek vyakti ko de di hai. Unka jawab isi chat mein aayega. Aap yahan bhi baat kar sakte hain: ${ops}.`;
    case "hi":
      return `ज़रूर, यह चैट हमारी डिलीवरी टीम के एक व्यक्ति को दे दी है। उनका जवाब इसी चैट में आएगा। आप यहाँ भी संपर्क कर सकते हैं: ${ops}।`;
    case "ta":
      return `சரி, இந்த உரையாடலை எங்கள் டெலிவரி குழுவில் ஒருவரிடம் ஒப்படைத்துவிட்டோம். அவருடைய பதில் இதே உரையாடலில் வரும். நீங்களும் தொடர்பு கொள்ளலாம்: ${ops}.`;
  }
}

export function unclear(lang: Lang, question: string): string {
  switch (lang) {
    case "en":
      return `Sorry, I didn't quite get that. ${question}`;
    case "hinglish":
      return `Sorry, samajh nahi aaya. ${question}`;
    case "hi":
      return `माफ़ कीजिए, हम ठीक से समझ नहीं पाए। ${question}`;
    case "ta":
      return `மன்னிக்கவும், புரியவில்லை. ${question}`;
  }
}

export function statusInfo(p: Persona, question: string): string {
  switch (p.lang) {
    case "en":
      return `Your ${p.item} is safe with us and ready for the next delivery. ${question}`;
    case "hinglish":
      return `Aapka ${p.item} hamare paas safe hai aur agli delivery ke liye ready hai. ${question}`;
    case "hi":
      return `आपका ${p.item} हमारे पास सुरक्षित है और अगली डिलीवरी के लिए तैयार है। ${question}`;
    case "ta":
      return `உங்கள் ${p.item} எங்களிடம் பாதுகாப்பாக உள்ளது, அடுத்த டெலிவரிக்குத் தயாராக உள்ளது. ${question}`;
  }
}

export function greetBack(p: Persona, question: string): string {
  switch (p.lang) {
    case "en":
      return `Hi ${p.name}! ${question}`;
    case "hinglish":
      return `Hi ${p.name} ji! ${question}`;
    case "hi":
      return `नमस्ते ${p.name} जी! ${question}`;
    case "ta":
      return `வணக்கம் ${p.name}! ${question}`;
  }
}

export function reminderText(p: Persona, question: string): string {
  switch (p.lang) {
    case "en":
      return `Hi ${p.name}, just a gentle reminder about your ${p.item} from ${p.brand}. ${question}`;
    case "hinglish":
      return `Hi ${p.name}, aapke ${p.item} (${p.brand}) ke baare mein ek chhota sa reminder. ${question}`;
    case "hi":
      return `नमस्ते ${p.name} जी, आपके ${p.item} (${p.brand}) के बारे में एक छोटा-सा रिमाइंडर। ${question}`;
    case "ta":
      return `வணக்கம் ${p.name}, உங்கள் ${p.item} (${p.brand}) பற்றி ஒரு சிறிய நினைவூட்டல். ${question}`;
  }
}

export function noReplyHandoff(lang: Lang): string {
  switch (lang) {
    case "en":
      return "We haven't heard back, so our delivery team will follow up with you. You can reply here anytime.";
    case "hinglish":
      return "Aapka jawab nahi aaya, isliye hamari delivery team aapse sampark karegi. Aap kabhi bhi yahan reply kar sakte hain.";
    case "hi":
      return "आपका जवाब नहीं आया, इसलिए हमारी डिलीवरी टीम आपसे संपर्क करेगी। आप कभी भी यहाँ जवाब दे सकते हैं।";
    case "ta":
      return "உங்களிடமிருந்து பதில் வரவில்லை, எனவே எங்கள் டெலிவரி குழு உங்களைத் தொடர்பு கொள்ளும். எப்போது வேண்டுமானாலும் இங்கே பதிலளிக்கலாம்.";
  }
}

export function tmsUnavailable(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Thanks! I've noted your request. Our system is a little slow right now, so our team will confirm it with you shortly.";
    case "hinglish":
      return "Shukriya! Aapki request note kar li gayi hai. Abhi system thoda slow hai, isliye hamari team jaldi hi aapko confirm karegi.";
    case "hi":
      return "धन्यवाद! आपका अनुरोध दर्ज कर लिया गया है। अभी सिस्टम थोड़ा धीमा है, इसलिए हमारी टीम जल्द ही आपको पुष्टि करेगी।";
    case "ta":
      return "நன்றி! உங்கள் கோரிக்கையைக் குறித்துக்கொண்டோம். தற்போது எங்கள் சிஸ்டம் சற்று மெதுவாக உள்ளது, எனவே எங்கள் குழு விரைவில் உங்களுக்கு உறுதிப்படுத்தும்.";
  }
}

export function handoffGeneric(lang: Lang, ops: string): string {
  switch (lang) {
    case "en":
      return `I'll pass this to our delivery team so they can help you directly. You can also reach us at: ${ops}.`;
    case "hinglish":
      return `Hum yeh hamari delivery team ko bhej rahe hain, woh seedha aapki madad karenge. Aap yahan bhi contact kar sakte hain: ${ops}.`;
    case "hi":
      return `हम इसे हमारी डिलीवरी टीम को भेज रहे हैं, वे सीधे आपकी मदद करेंगे। आप यहाँ भी संपर्क कर सकते हैं: ${ops}।`;
    case "ta":
      return `இதை எங்கள் டெலிவரி குழுவிடம் அனுப்புகிறோம், அவர்கள் நேரடியாக உதவுவார்கள். நீங்களும் தொடர்பு கொள்ளலாம்: ${ops}.`;
  }
}

export function welcome(lang: Lang): string {
  switch (lang) {
    case "en":
      return "You're welcome! Have a great day 🙂";
    case "hinglish":
      return "Welcome ji! Aapka din accha rahe 🙂";
    case "hi":
      return "आपका स्वागत है! आपका दिन शुभ हो 🙂";
    case "ta":
      return "உதவியதில் மகிழ்ச்சி! இனிய நாளாக அமையட்டும் 🙂";
  }
}

export function prepaidNotAvailable(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Sorry, online payment isn't available for this order, but we can deliver it again with cash on delivery.";
    case "hinglish":
      return "Sorry, is order ke liye online payment available nahi hai, par hum cash on delivery ke saath dobara deliver kar sakte hain.";
    case "hi":
      return "माफ़ कीजिए, इस ऑर्डर के लिए ऑनलाइन भुगतान उपलब्ध नहीं है, लेकिन हम नकद भुगतान के साथ दोबारा डिलीवरी कर सकते हैं।";
    case "ta":
      return "மன்னிக்கவும், இந்த ஆர்டருக்கு ஆன்லைன் கட்டணம் இல்லை, ஆனால் பணம் செலுத்தும் வசதியுடன் மீண்டும் டெலிவரி செய்யலாம்.";
  }
}

/** Removes emoji for brands with a formal tone. */
export function applyTone(text: string, tone: Tone): string {
  if (tone !== "formal") return text;
  return text.replace(/\s?[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\uFE0F?/gu, "").replace(/ {2,}/g, " ").trim();
}

// ---------------- complaints and hedges ----------------

/**
 * First words after a complaint about the courier or the service. Sincere, no blame on the customer
 * or on the courier, and no promise (no refund, no "this won't happen again", no "he will call").
 */
export function apology(lang: Lang): string {
  switch (lang) {
    case "en":
      return "I'm really sorry about this, it shouldn't have happened. I've noted what you told us.";
    case "hinglish":
      return "Iske liye sach mein maafi chahte hain, aisa nahi hona chahiye tha. Aapki baat humne note kar li hai.";
    case "hi":
      return "इसके लिए हमें सच में खेद है, ऐसा नहीं होना चाहिए था। आपकी बात हमने नोट कर ली है।";
    case "ta":
      return "இதற்கு மிகவும் வருந்துகிறோம், இப்படி நடந்திருக்கக் கூடாது. நீங்கள் சொன்னதைப் பதிவு செய்துவிட்டோம்.";
  }
}

/** The customer hasn't decided yet ("hmm sochta hu"): give them time; nothing is written. */
export function hedgeWait(lang: Lang, pending: boolean): string {
  switch (lang) {
    case "en":
      return pending
        ? "Of course, take your time. Nothing changes until you say yes. Just reply here once you've decided."
        : "Of course, take your time. Just reply here once you've decided.";
    case "hinglish":
      return pending
        ? "Bilkul, aaram se sochiye. Jab tak aap haan nahi kahenge, kuch change nahi hoga. Decide karke yahin reply kar dijiye."
        : "Bilkul, aaram se sochiye. Decide karke yahin reply kar dijiye.";
    case "hi":
      return pending
        ? "बिल्कुल, आराम से सोचिए। जब तक आप हाँ नहीं कहेंगे, कुछ नहीं बदलेगा। तय करके यहीं जवाब दे दीजिए।"
        : "बिल्कुल, आराम से सोचिए। तय करके यहीं जवाब दे दीजिए।";
    case "ta":
      return pending
        ? "சரி, நிதானமாக யோசியுங்கள். நீங்கள் ஆம் என்று சொல்லும் வரை எதுவும் மாறாது. முடிவு செய்ததும் இங்கே பதில் அனுப்புங்கள்."
        : "சரி, நிதானமாக யோசியுங்கள். முடிவு செய்ததும் இங்கே பதில் அனுப்புங்கள்.";
  }
}

/** "Which order was this? How much?": the facts from the shipment itself, nothing else. */
export function orderInfo(p: Persona): string {
  const cash = p.amount > 0;
  switch (p.lang) {
    case "en":
      return `This is your ${p.item} from ${p.brand} (AWB ending ${p.awb4})${cash ? `, ₹${p.amount} to pay on delivery` : ", already paid"}.`;
    case "hinglish":
      return `Yeh aapka ${p.brand} ka ${p.item} hai (AWB ...${p.awb4})${cash ? `, delivery par ₹${p.amount} dene hain` : ", payment ho chuka hai"}.`;
    case "hi":
      return `यह आपका ${p.brand} का ${p.item} है (AWB ...${p.awb4})${cash ? `, डिलीवरी पर ₹${p.amount} देने हैं` : `, भुगतान हो चुका है`}।`;
    case "ta":
      return `இது ${p.brand}-இலிருந்து உங்கள் ${p.item} (AWB ...${p.awb4})${cash ? `, டெலிவரியின்போது ₹${p.amount} செலுத்த வேண்டும்` : `, பணம் ஏற்கனவே செலுத்தப்பட்டது`}.`;
  }
}

/** Lead-in when the customer asks to change the address and hasn't sent it yet. */
export function addressChangeLead(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Sure, we can update the address.";
    case "hinglish":
      return "Zaroor, address update kar dete hain.";
    case "hi":
      return "ज़रूर, पता अपडेट कर देते हैं।";
    case "ta":
      return "சரி, முகவரியைப் புதுப்பிக்கலாம்.";
  }
}

/** "Can I pick it up from your hub?": an honest no, and what we can do instead. */
export function hubPickupNotOffered(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Sorry, we can't set up a pickup from our hub in this chat. We can deliver it to a new address or on another day.";
    case "hinglish":
      return "Sorry, hub se pickup hum is chat mein arrange nahi kar sakte. Hum naye address par ya kisi aur din deliver kar sakte hain.";
    case "hi":
      return "माफ़ कीजिए, हब से पिकअप हम इस चैट में तय नहीं कर सकते। हम नए पते पर या किसी और दिन डिलीवरी कर सकते हैं।";
    case "ta":
      return "மன்னிக்கவும், ஹப்பில் இருந்து நேரில் வாங்குவதை இந்த சாட்டில் ஏற்பாடு செய்ய முடியாது. புதிய முகவரிக்கோ வேறு நாளிலோ டெலிவரி செய்யலாம்.";
  }
}

// Why we got in touch, per NDR reason: said in the call opening and when the customer asks
// "why are you calling?". Neutral "we", no gendered verbs.
const REASON_SENTENCE: Record<string, Record<Lang, string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: "Our courier came to deliver it but couldn't reach you.",
    hinglish: "Hamare courier deliver karne aaye the, par aapse baat nahi ho payi.",
    hi: "हमारे कूरियर डिलीवरी के लिए आए थे, पर आपसे बात नहीं हो पाई।",
    ta: "எங்கள் கூரியர் டெலிவரி செய்ய வந்தார், ஆனால் உங்களைத் தொடர்புகொள்ள முடியவில்லை.",
  },
  ADDRESS_ISSUE: {
    en: "Our courier couldn't find your address.",
    hinglish: "Hamare courier ko aapka address nahi mila.",
    hi: "हमारे कूरियर को आपका पता नहीं मिला।",
    ta: "எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை.",
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: "You asked us to deliver it later.",
    hinglish: "Aapne delivery baad mein karne ko kaha tha.",
    hi: "आपने डिलीवरी बाद में करने को कहा था।",
    ta: "டெலிவரியை பிறகு செய்யச் சொன்னீர்கள்.",
  },
  CUSTOMER_REFUSED: {
    en: "Our courier noted that the delivery was refused.",
    hinglish: "Courier ne note kiya ki delivery lene se mana kiya gaya.",
    hi: "कूरियर ने बताया कि डिलीवरी लेने से मना किया गया।",
    ta: "டெலிவரி மறுக்கப்பட்டதாக கூரியர் குறிப்பிட்டுள்ளார்.",
  },
  COD_NOT_READY: {
    en: "Our courier came, but the cash payment couldn't be made.",
    hinglish: "Courier aaye the, par cash payment nahi ho paya.",
    hi: "कूरियर आए थे, पर नकद भुगतान नहीं हो पाया।",
    ta: "கூரியர் வந்தார், ஆனால் பணம் செலுத்த முடியவில்லை.",
  },
};

export function reasonSentence(lang: Lang, reason: string): string {
  return REASON_SENTENCE[reason]?.[lang] ?? "";
}

/** What we're here to do, after the reason. */
export function offerHelp(lang: Lang): string {
  switch (lang) {
    case "en":
      return "We'd like to sort out the delivery with you now.";
    case "hinglish":
      return "Hum abhi aapke saath delivery theek se set karna chahte hain.";
    case "hi":
      return "हम अभी आपके साथ डिलीवरी ठीक से तय करना चाहते हैं।";
    case "ta":
      return "இப்போதே உங்களுடன் டெலிவரியை சரிசெய்ய விரும்புகிறோம்.";
  }
}

/**
 * "Why are you calling?": who we are, the parcel and why we got in touch. The next question follows,
 * so no "we'd like to sort it out" filler between them.
 */
export function whyContact(p: Persona, reason: string): string {
  const why = reasonSentence(p.lang, reason);
  switch (p.lang) {
    case "en":
      return `This is Dellivery, delivering your ${p.item} from ${p.brand}. ${why}`;
    case "hinglish":
      return `Yeh Dellivery hai, aapka ${p.brand} wala ${p.item} deliver kar rahe hain. ${why}`;
    case "hi":
      return `यह Dellivery है, आपका ${p.brand} वाला ${p.item} डिलीवर कर रहे हैं। ${why}`;
    case "ta":
      return `இது Dellivery, ${p.brand} நிறுவனத்தின் உங்கள் ${p.item}-ஐ டெலிவரி செய்கிறோம். ${why}`;
  }
}

/** "Who is this? Is this a bot?" with "why": the automated assistant, the parcel and the reason in one go. */
export function whoAndWhy(p: Persona, reason: string): string {
  const why = reasonSentence(p.lang, reason);
  switch (p.lang) {
    case "en":
      return `I'm Dellivery's automated assistant, calling about your ${p.item} from ${p.brand}. ${why}`;
    case "hinglish":
      return `Main Dellivery ka automated assistant hoon, aapke ${p.brand} wale ${p.item} ke baare mein call hai. ${why}`;
    case "hi":
      return `मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, आपके ${p.brand} वाले ${p.item} के बारे में कॉल है। ${why}`;
    case "ta":
      return `நான் Dellivery-யின் தானியங்கி உதவியாளர், ${p.brand} நிறுவனத்தின் உங்கள் ${p.item} பற்றி. ${why}`;
  }
}

// Asked again "why are you calling?": the same facts (who, the parcel, why) in other words, said
// plainly, because a second ask means the first answer didn't land (Kartik's call 1, 25 Dec).
const WHY_AGAIN: Record<string, Record<Lang, (item: string) => string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: (i) => `We're Dellivery, bringing your ${i}. The last try didn't reach you, so we need a time you'll be in.`,
    hinglish: (i) => `Hum Dellivery se hain, aapka ${i} ready hai. Pichhli baar aapse baat nahi ho payi, isliye aapka time chahiye.`,
    hi: (i) => `हम Dellivery से हैं, आपका ${i} तैयार है। पिछली बार आपसे बात नहीं हो पाई, इसलिए आपका समय चाहिए।`,
    ta: (i) => `நாங்கள் Dellivery, உங்கள் ${i} தயாராக உள்ளது. கடந்த முறை உங்களைத் தொடர்புகொள்ள முடியவில்லை, அதனால் உங்களுக்கு வசதியான நேரம் வேண்டும்.`,
  },
  ADDRESS_ISSUE: {
    en: (i) => `We're Dellivery, bringing your ${i}. Our courier couldn't find your address, so we need the right one.`,
    hinglish: (i) => `Hum Dellivery se hain, aapka ${i} la rahe hain. Courier ko aapka address nahi mila, isliye sahi address chahiye.`,
    hi: (i) => `हम Dellivery से हैं, आपका ${i} ला रहे हैं। कूरियर को आपका पता नहीं मिला, इसलिए सही पता चाहिए।`,
    ta: (i) => `நாங்கள் Dellivery, உங்கள் ${i}-ஐ கொண்டு வருகிறோம். கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை, அதனால் சரியான முகவரி வேண்டும்.`,
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: (i) => `We're Dellivery, bringing your ${i}. You'd asked for it later, so we need the day that suits you.`,
    hinglish: (i) => `Hum Dellivery se hain, aapka ${i} la rahe hain. Aapne ise baad mein mangwaya tha, isliye aapka din chahiye.`,
    hi: (i) => `हम Dellivery से हैं, आपका ${i} ला रहे हैं। आपने इसे बाद में मँगवाया था, इसलिए आपका दिन चाहिए।`,
    ta: (i) => `நாங்கள் Dellivery, உங்கள் ${i}-ஐ கொண்டு வருகிறோம். பிறகு கொண்டு வரச் சொன்னீர்கள், அதனால் உங்களுக்கு வசதியான நாள் வேண்டும்.`,
  },
  CUSTOMER_REFUSED: {
    en: (i) => `We're Dellivery, with your ${i}. Our courier noted it as refused, so we're checking with you first.`,
    hinglish: (i) => `Hum Dellivery se hain, aapke ${i} ke liye. Courier ne delivery mana likhi hai, isliye pehle aapse pooch rahe hain.`,
    hi: (i) => `हम Dellivery से हैं, आपके ${i} के लिए। कूरियर ने डिलीवरी मना लिखी है, इसलिए पहले आपसे पूछ रहे हैं।`,
    ta: (i) => `நாங்கள் Dellivery, உங்கள் ${i} பற்றி. டெலிவரி மறுக்கப்பட்டதாக கூரியர் குறிப்பிட்டுள்ளார், அதனால் முதலில் உங்களிடம் கேட்கிறோம்.`,
  },
  COD_NOT_READY: {
    en: (i) => `We're Dellivery, bringing your ${i}. The cash payment couldn't be made last time, so we're checking how to deliver it.`,
    hinglish: (i) => `Hum Dellivery se hain, aapka ${i} la rahe hain. Pichhli baar cash payment nahi ho paya, isliye aapse pooch rahe hain.`,
    hi: (i) => `हम Dellivery से हैं, आपका ${i} ला रहे हैं। पिछली बार नकद भुगतान नहीं हो पाया, इसलिए आपसे पूछ रहे हैं।`,
    ta: (i) => `நாங்கள் Dellivery, உங்கள் ${i}-ஐ கொண்டு வருகிறோம். கடந்த முறை பணம் செலுத்த முடியவில்லை, அதனால் உங்களிடம் கேட்கிறோம்.`,
  },
};

// Asked a third time, usually as "then why aren't you just delivering it?": why we need their time.
const WHY_THIRD: Record<string, Record<Lang, (item: string) => string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: (i) => `Dellivery can only send your ${i} again once we know you'll be in, since the last try didn't reach you.`,
    hinglish: (i) => `Dellivery se hum aapka ${i} tabhi dobara bhejenge jab aap ghar par hon, kyunki pichhli baar baat nahi ho payi.`,
    hi: (i) => `Dellivery से हम आपका ${i} तभी दोबारा भेजेंगे जब आप घर पर हों, क्योंकि पिछली बार बात नहीं हो पाई।`,
    ta: (i) => `நீங்கள் வீட்டில் இருக்கும் நேரம் தெரிந்தால்தான் Dellivery உங்கள் ${i}-ஐ மீண்டும் அனுப்ப முடியும், ஏனெனில் கடந்த முறை உங்களைத் தொடர்புகொள்ள முடியவில்லை.`,
  },
};

/** The third answer to "why?"; reasons without one of their own use the first answer again. */
export function whyContactThird(p: Persona, reason: string): string {
  const f = WHY_THIRD[reason];
  return f ? f[p.lang](p.item) : whyContact(p, reason);
}

/** Asked again "why are you calling?": who we are, the parcel and the reason, in other words than the first answer. */
export function whyContactAgain(p: Persona, reason: string): string {
  const f = WHY_AGAIN[reason] ?? WHY_AGAIN.CUSTOMER_NOT_REACHABLE;
  return f[p.lang](p.item);
}

/**
 * "Will the courier call me before coming?": the courier has the customer's number (it's on the
 * shipment), but whether they ring first isn't ours to promise.
 */
/**
 * "Is this a scam? I won't give an OTP": who we are and which parcel, and that THIS assistant asks for
 * no OTP, card or bank details. It says nothing about the courier's doorstep process (not our fact).
 */
/** "Can you repeat?": a short lead before the question said again. */
export function repeatLead(lang: Lang): string {
  return { en: "Sure.", hinglish: "Ji,", hi: "जी,", ta: "சரி," }[lang];
}

/** "Kitne baje aayega exactly?": honest, no promise. */
export function noExactTime(lang: Lang): string {
  switch (lang) {
    case "en":
      return "I can't promise an exact time; the courier comes within the slot you choose.";
    case "hinglish":
      return "Exact time ka vaada nahi kar sakte; courier aapke chune hue slot ke andar aayega.";
    case "hi":
      return "सही समय का वादा नहीं कर सकते; कूरियर आपके चुने हुए स्लॉट के अंदर आएगा।";
    case "ta":
      return "சரியான நேரத்தை உறுதியளிக்க முடியாது; நீங்கள் தேர்ந்தெடுக்கும் நேரத்துக்குள் கூரியர் வருவார்.";
  }
}

/** "Raat 10 baje aana", "after 9 pm?": deliveries end with the evening slot (4-8 PM). */
export function lateHoursAnswer(lang: Lang): string {
  switch (lang) {
    case "en":
      return "We deliver only till 8 PM, so the latest we can come is the evening (4–8 PM).";
    case "hinglish":
      return "Delivery sirf 8 baje tak hoti hai, toh sabse late hum shaam (4–8 baje) mein aa sakte hain.";
    case "hi":
      return "डिलीवरी सिर्फ़ रात 8 बजे तक होती है, इसलिए सबसे देर से हम शाम (4–8 बजे) में आ सकते हैं।";
    case "ta":
      return "டெலிவரி இரவு 8 மணி வரை மட்டுமே, அதனால் அதிகபட்சம் மாலை (4–8 மணி) வர முடியும்.";
  }
}

/** "I'm driving, call me later": no pushing; the desk follows up. */
export function callbackLater(lang: Lang): string {
  switch (lang) {
    case "en":
      return "No problem, I won't keep you. Our delivery team will get back to you later.";
    case "hinglish":
      return "Koi baat nahi, abhi aapka samay nahi lenge. Hamari delivery team aapse baad mein sampark karegi.";
    case "hi":
      return "कोई बात नहीं, अभी आपका समय नहीं लेंगे। हमारी डिलीवरी टीम आपसे बाद में संपर्क करेगी।";
    case "ta":
      return "பரவாயில்லை, இப்போது உங்கள் நேரத்தை எடுக்க மாட்டோம். எங்கள் டெலிவரி குழு பிறகு உங்களைத் தொடர்பு கொள்ளும்.";
  }
}

/** "What time is evening exactly?": the slot's window, in words that read well and speak well. */
export function slotWindow(lang: Lang, slot: Slot): string {
  const w: Record<Lang, Record<Slot, string>> = {
    en: { morning: "Morning means any time till 12 noon.", afternoon: "Afternoon means between 12 and 4 PM.", evening: "Evening means between 4 and 8 PM." },
    hinglish: { morning: "Subah matlab 12 baje tak.", afternoon: "Dopahar matlab 12 se 4 baje ke beech.", evening: "Shaam matlab 4 se 8 baje ke beech." },
    hi: { morning: "सुबह यानी 12 बजे तक।", afternoon: "दोपहर यानी 12 से 4 बजे के बीच।", evening: "शाम यानी 4 से 8 बजे के बीच।" },
    ta: { morning: "காலை என்றால் மதியம் 12 மணி வரை.", afternoon: "மதியம் என்றால் 12 முதல் 4 மணி வரை.", evening: "மாலை என்றால் 4 முதல் 8 மணி வரை." },
  };
  return w[lang][slot];
}

export function scamAnswer(p: Persona, voice = false): string {
  // On a call the lead-in goes: the turn has to fit one breath with the next question.
  const lead = (x: string) => (voice ? "" : `${x} `);
  switch (p.lang) {
    case "en":
      return `${lead("Fair question.")}This is Dellivery, about your ${p.item} from ${p.brand}. I won't ask you for any OTP, card or bank details.`;
    case "hinglish":
      return `${lead("Sahi sawaal hai.")}Yeh Dellivery hai, aapke ${p.brand} wale ${p.item} ke baare mein. Hum aapse koi OTP, card ya bank details nahi maangenge.`;
    case "hi":
      return `${lead("सही सवाल है।")}यह Dellivery है, आपके ${p.brand} वाले ${p.item} के बारे में। हम आपसे कोई OTP, कार्ड या बैंक जानकारी नहीं माँगेंगे।`;
    case "ta":
      return `${lead("நல்ல கேள்வி.")}இது Dellivery, ${p.brand} நிறுவனத்தின் உங்கள் ${p.item} பற்றி. உங்களிடம் OTP, கார்டு அல்லது வங்கி விவரங்கள் எதையும் கேட்க மாட்டோம்.`;
  }
}

export function courierCallAnswer(lang: Lang): string {
  switch (lang) {
    case "en":
      return "The courier has your number, but I can't promise they'll call before coming.";
    case "hinglish":
      return "Courier ke paas aapka number hai, par pehle call ka vaada nahi kar sakte.";
    case "hi":
      return "कूरियर के पास आपका नंबर है, पर पहले कॉल का वादा नहीं कर सकते।";
    case "ta":
      return "கூரியரிடம் உங்கள் எண் உள்ளது, ஆனால் வருவதற்கு முன் அழைப்பார் என்று உறுதியளிக்க முடியாது.";
  }
}

// ---------------- earliest slot, excuses, frustration ----------------

/** "As soon as possible": the earliest bookable slot, as a read-back that waits for a yes. */
export function confirmEarliest(lang: Lang, day: string, slot: string, voice = false): string {
  switch (lang) {
    case "en":
      return `The earliest we can come is ${day}, ${slot}. Shall I book it?${voice ? "" : " Reply Yes to confirm, or tell me another day."}`;
    case "hinglish":
      return `Sabse jaldi hum ${day}, ${slot} mein aa sakte hain. Book kar dein?${voice ? "" : " Haan likhiye, ya koi aur din bataiye."}`;
    case "hi":
      return `सबसे जल्दी हम ${day} को ${slot} आ सकते हैं। क्या यह बुक कर दें?${voice ? "" : ` पुष्टि के लिए "हाँ" लिखें, या कोई और दिन बताइए।`}`;
    case "ta":
      return `நாங்கள் மிக விரைவில் வரக்கூடியது ${day}, ${slot}. முன்பதிவு செய்யலாமா?${voice ? "" : ` உறுதிசெய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது வேறு நாளைச் சொல்லுங்கள்.`}`;
  }
}

/** The same read-back in other words, so the customer never hears one question twice in a row. */
export function confirmAgain(lang: Lang, day: string, slot: string, voice = false, earliest = false): string {
  switch (lang) {
    case "en":
      return `${earliest ? `Yes, the earliest is ${day}, ${slot}.` : `So that's ${day}, ${slot}.`} Shall I go ahead and book it?${voice ? "" : " Reply Yes, or tell me another day."}`;
    case "hinglish":
      return `${earliest ? `Ji, sabse jaldi ${day}, ${slot} hi hai.` : `Toh ${day}, ${slot}.`} Ise book kar dein?${voice ? "" : " Haan likhiye, ya koi aur din bataiye."}`;
    case "hi":
      return `${earliest ? `जी, सबसे जल्दी ${day}, ${slot} ही है।` : `तो ${day}, ${slot}।`} इसे बुक कर दें?${voice ? "" : ` "हाँ" लिखें, या कोई और दिन बताइए।`}`;
    case "ta":
      return `${earliest ? `ஆம், மிக விரைவான நேரம் ${day}, ${slot}.` : `அப்படியென்றால் ${day}, ${slot}.`} இதை முன்பதிவு செய்யலாமா?${voice ? "" : ` "ஆம்" என்று சொல்லுங்கள், அல்லது வேறு நாளைச் சொல்லுங்கள்.`}`;
  }
}

/** "I was in a meeting, couldn't pick up": no apology for our fault, no blame, just understanding. */
export function excuseAck(lang: Lang): string {
  switch (lang) {
    case "en":
      return "No problem, that happens.";
    case "hinglish":
      return "Koi baat nahi, aisa ho jata hai.";
    case "hi":
      return "कोई बात नहीं, ऐसा हो जाता है।";
    case "ta":
      return "பரவாயில்லை, அப்படி நடப்பது சகஜம்.";
  }
}

/**
 * Once, after a mild insult at the bot ("are you dumb?", "pagal ho kya?"): we heard the frustration,
 * then straight back to the point. Not an apology: nothing went wrong that we'd be sorry for, and a
 * "sorry" here plus one for a real complaint is the double apology callers notice.
 */
export function frustrationAck(lang: Lang): string {
  switch (lang) {
    case "en":
      return "I hear you, let's get this sorted.";
    case "hinglish":
      return "Samajh sakte hain, chaliye jaldi set karte hain.";
    case "hi":
      return "समझ सकते हैं, चलिए जल्दी तय करते हैं।";
    case "ta":
      return "புரிகிறது, சீக்கிரம் முடித்துவிடலாம்.";
  }
}

/** "I need it delivered" while a slot waits for a yes: we heard them, then the read-back. */
export function willDeliver(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Sure, we'll get it to you.";
    case "hinglish":
      return "Bilkul, hum ise aap tak pahunchayenge.";
    case "hi":
      return "बिल्कुल, हम इसे आप तक पहुँचाएँगे।";
    case "ta":
      return "சரி, இதை உங்களிடம் கொண்டு வந்து தருவோம்.";
  }
}

/** Said before the read-back when the customer's "okay" came with "wait" or "hold on". */
export function noRush(lang: Lang): string {
  switch (lang) {
    case "en":
      return "No rush.";
    case "hinglish":
      return "Koi jaldi nahi.";
    case "hi":
      return "कोई जल्दी नहीं।";
    case "ta":
      return "அவசரம் இல்லை.";
  }
}
