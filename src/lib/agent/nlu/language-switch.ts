// When a conversation changes its reply language.
//
// Per-message detection (lang.ts) reads every message on its own, so a bare "Yes. Go ahead." on a
// Hindi call read as English and flipped the call to English with another voice just before the
// booking line (Kartik's call, 25 Dec 19:31 IST). A switch now needs a clear signal:
//  - an explicit request ("please speak in Hindi", "Hindi mein bolo", "English please",
//    "தமிழ்ல பேசுங்க"), which also re-says the open question in that language; or
//  - a substantial message in the other language: acknowledgements ("ok", "haan", "theek hai",
//    "sure", "go ahead") don't count, and English, which the detector only guesses from word count,
//    needs four real words; Hindi, Hinglish and Tamil carry their own evidence (script or marker
//    words), so one real word ("kal", "parso", "कल") is enough, but "haan" or "theek hai" is not.

import type { Lang } from "@/lib/brands/config";
import { countDevanagari, latinTokens } from "./text";

// Words that carry no language choice: acknowledgements, fillers, politeness and address terms.
const ACK = new Set(
  (
    "yes yeah yea yep yup ya yaa yah ok okay okey okk okie k kk sure fine go ahead alright allright right correct " +
    "done good great cool perfect nice please pls plz thanks thank thankyou thx ty you no nope nah not " +
    "haan haa han ha hanji hmm hm hmmm mm uh um umm oh ohh ah ji jee theek thik thick hai he h accha acha achha " +
    "achchha bilkul sahi shukriya dhanyavad dhanyawad seri sari sarii aama aamam illa sir madam mam maam bro " +
    "bhai bhaiya yaar boss dude do it its it's that this is the a an so and then proceed confirm confirmed " +
    "absolutely exactly totally agreed true"
  ).split(/\s+/),
);
const SCRIPT_ACK = new Set(
  "हाँ हां हा हाँजी जी ठीक है हैं अच्छा अच्छे ओके ओक हम्म बिल्कुल सही धन्यवाद शुक्रिया भाई यार हाँ। जी। सरि சரி ஆமா ஆமாம் ஓகே நன்றி சார் ம்ம்".split(
    /\s+/,
  ),
);

/** Words that say something beyond "yes / ok", in any script. */
export function substantiveWords(text: string): number {
  const latin = latinTokens(text).filter((w) => /[a-z]/.test(w) && !ACK.has(w)).length;
  const script = (text.match(/[\u0900-\u097F]+|[\u0B80-\u0BFF]+/gu) ?? []).filter((w) => !SCRIPT_ACK.has(w)).length;
  return latin + script;
}

type Family = "en" | "hindi" | "hinglish" | "ta";

const NAME_FAMILY: [RegExp, Family][] = [
  [/^(english|angrezi|angreji|angrezee|inglish|इंग्लिश|अंग्रेज़ी|अंग्रेजी|ஆங்கில\S*|இங்கிலீஷ்\S*)$/iu, "en"],
  [/^hinglish$/i, "hinglish"],
  [/^(hindi|हिंदी|हिन्दी|ஹிந்தி\S*|இந்தி\S*)$/iu, "hindi"],
  [/^(tamil|तमिल|தமிழ்\S*|தமிழி\S*)$/iu, "ta"],
];

const LANG_NAME = "english|angrezi|angreji|angrezee|inglish|hinglish|hindi|tamil";
const SCRIPT_NAME = "इंग्लिश|अंग्रेज़ी|अंग्रेजी|हिंदी|हिन्दी|तमिल";
const TAMIL_NAME = "ஆங்கில\\S*|இங்கிலீஷ்\\S*|ஹிந்தி\\S*|இந்தி\\S*|தமிழ்\\S*|தமிழி\\S*";

// Each pattern captures the language name in group 1.
const REQUESTS: RegExp[] = [
  // "please speak in Hindi", "can we talk in English", "switch to Tamil", "reply in Hindi only"
  new RegExp(`\\b(?:speak|speaking|talk|talking|reply|respond|answer|say|tell|continue|switch|change|explain|chat|write|converse|communicate)\\b[^.?!]{0,30}?\\b(?:in|into|to)\\s+(${LANG_NAME})\\b`, "iu"),
  // "do you speak Hindi?", "can you talk English"
  new RegExp(`\\b(?:you|u)\\s+(?:speak|talk|understand)\\s+(${LANG_NAME})\\b`, "iu"),
  // "Hindi please", "English pls", "in English please"
  new RegExp(`\\b(${LANG_NAME})\\s+(?:please|pls|plz|only|bolo|boliye|baat)\\b`, "iu"),
  new RegExp(`\\b(?:please|pls|plz)\\s+(?:in\\s+)?(${LANG_NAME})\\b`, "iu"),
  // "Hindi mein bolo", "English me baat karo", "Tamil la pesunga"
  new RegExp(`\\b(${LANG_NAME})\\s*-?\\s*(?:mein|me|main|mai|mei|mien)\\b`, "iu"),
  new RegExp(`\\b(${LANG_NAME})\\s*-?\\s*(?:la|le|lae|lay|lu)\\s+(?:pesu|pesunga|pesungo|pesalama|sollu|sollunga|pesa|pesuveengala)\\w*`, "iu"),
  // "हिंदी में बोलिए", "इंग्लिश में बात करो"
  new RegExp(`(${SCRIPT_NAME})\\s*(?:में|मे|मैं)`, "u"),
  // "தமிழ்ல பேசுங்க", "ஆங்கிலத்தில் சொல்லுங்கள்"
  new RegExp(`(${TAMIL_NAME})\\s*(?:பேசு|சொல்லு|பேச|சொல)`, "u"),
];

function familyOf(name: string): Family | null {
  for (const [re, f] of NAME_FAMILY) if (re.test(name.trim())) return f;
  return null;
}

/** The language family the customer explicitly asks for, or null. The last request in the message wins. */
function requestedFamily(text: string): Family | null {
  let best: { at: number; f: Family } | null = null;
  for (const re of REQUESTS) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(g)) {
      const f = familyOf(m[1] ?? "");
      if (f && (!best || (m.index ?? 0) >= best.at)) best = { at: m.index ?? 0, f };
    }
  }
  if (best) return best.f;
  // The message is just a language name ("Hindi?", "English", "Tamil please").
  const tokens = text
    .trim()
    .split(/[\s,.!?।]+/u)
    .filter(Boolean);
  if (tokens.length >= 1 && tokens.length <= 3) {
    const names = tokens.map(familyOf).filter((f): f is Family => !!f);
    const rest = tokens.filter((t) => !familyOf(t)).every((t) => ACK.has(t.toLowerCase()));
    if (names.length === 1 && rest) return names[0];
  }
  return null;
}

/**
 * The reply language an explicit request asks for, given the current one, or null when the message
 * asks for none. "Hindi" keeps Hindi or Hinglish if the conversation is already in one of them,
 * else follows the request's own script (Devanagari -> Hindi, Roman -> Hinglish).
 */
export function requestedLanguage(text: string, current: Lang): Lang | null {
  const f = requestedFamily(text);
  if (!f) return null;
  if (f === "en" || f === "ta" || f === "hinglish") return f;
  if (current === "hi" || current === "hinglish") return current;
  return countDevanagari(text) >= 2 ? "hi" : "hinglish";
}

/**
 * Whether a detected language should replace the conversation's current one. Explicit requests go
 * through requestedLanguage; this is for the detector's guess on an ordinary message.
 */
export function shouldSwitchLanguage(current: Lang, detected: Lang | null, text: string): boolean {
  if (!detected || detected === current) return false;
  const words = substantiveWords(text);
  return detected === "en" ? words >= 4 : words >= 1;
}

/** The short line that grants a language request before the question is said again. */
export function languageAck(lang: Lang): string {
  switch (lang) {
    case "en":
      return "Sure, I'll continue in English.";
    case "hinglish":
      return "Ji zaroor, Hindi mein baat karte hain.";
    case "hi":
      return "जी ज़रूर, हिंदी में बात करते हैं।";
    case "ta":
      return "சரி, தமிழில் பேசலாம்.";
  }
}

const SAME_FAMILY = (a: Lang, b: Lang) => a === b || ((a === "hi" || a === "hinglish") && (b === "hi" || b === "hinglish"));

/** Whether the conversation now speaks what was asked (a brand may not allow every language). */
export function requestGranted(asked: Lang, now: Lang): boolean {
  return SAME_FAMILY(asked, now);
}

// After the booking: "repeat that", "what time?", "kab aayega?" are answered with the booking itself.
const ASKS_AGAIN =
  /\b(repeat|again|come again|pardon|didn'?t (hear|get|catch)|what did you say|say that|dobara|fir se|phir se|kya bola|kya kaha|when|what time|which day|what day|kab|kis din|kitne baje|kitni baje)\b|दोबारा|फिर से|क्या बोला|क्या कहा|कब|किस दिन|कितने बजे|மறுபடி|திரும்ப|எப்போ|எந்த நாள்|எத்தனை மணி/iu;

const WHAT_AGAIN = /^\W*(wait\W*)?(what|sorry|huh|hello)\W*$|\bwhat\?/iu;

export function asksBookingAgain(text: string): boolean {
  return ASKS_AGAIN.test(text) || WHAT_AGAIN.test(text);
}

// "Bye bye", "nice", "cool, thanks": a sign-off after the booking, not a change to hand to a person.
const SIGN_OFF = /^\W*((ok(ay)?|bye|good ?bye|bye ?bye|tata|alvida|good ?night|nice|great|cool|awesome|perfect|super|alright|fine|chalo|chaliye|thanks?|thank you)\W*){1,3}$/iu;

export function isSignOff(text: string): boolean {
  return SIGN_OFF.test(text);
}
