// Turns a chat reply into text a TTS voice can read aloud naturally. The chat templates are written
// for a screen: emoji, line breaks, "₹649", "house/flat no.", "Reply Yes", pincodes as one number.
// Read aloud those sound wrong, so this rewrites them per language. Devanagari and Tamil stay as is.
// Pure and deterministic: the same reply always produces the same speech.

import type { Lang } from "@/lib/brands/config";
import { dayInfo } from "@/lib/agent/time";
import { LINK_IN_CHAT } from "./lines";
import { spokenPhrases } from "./phrasebook";

export interface SpeakOptions {
  /** The call's clock: a date that is today or tomorrow (IST) is said as "today" / "tomorrow". */
  now?: Date;
  /** The NDR reason, so "why we got in touch" uses the call's spoken wording. */
  reasonCode?: string | null;
  /** Read the AWB tail out. Only when the customer asked for it: on a call it's noise otherwise. */
  keepAwb?: boolean;
}

const OR: Record<Lang, string> = { en: "or", hinglish: "ya", hi: "या", ta: "அல்லது" };
const TO: Record<Lang, string> = { en: "to", hinglish: "se", hi: "से", ta: "முதல்" };

const MONTHS: Record<string, string> = {
  Jan: "January",
  Feb: "February",
  Mar: "March",
  Apr: "April",
  Jun: "June",
  Jul: "July",
  Aug: "August",
  Sep: "September",
  Oct: "October",
  Nov: "November",
  Dec: "December",
};
const DAYS: Record<string, string> = {
  Sun: "Sunday",
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
};

const EN_MONTH_INDEX: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const HI_MONTHS = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"];
const TA_MONTHS = ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"];
const RELATIVE: Record<Lang, [string, string]> = { en: ["today", "tomorrow"], hinglish: ["aaj", "kal"], hi: ["आज", "कल"], ta: ["இன்று", "நாளை"] };

// English day of the month as an ordinal word: TTS reads "28 Dec" as "two eight December" at worst,
// "the twenty-eighth" always the same way.
const ORDINAL = [
  "",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
  "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth",
  "thirty-first",
];

/** "today"/"tomorrow" for a calendar date, when the call's clock says so. */
function relativeFor(now: Date | undefined, day: number, month: number, lang: Lang): string {
  if (!now) return "";
  for (const o of [0, 1]) {
    const d = dayInfo(now, o);
    if (d.day === day && d.month === month) return RELATIVE[lang][o];
  }
  return "";
}

/** A date at most this many days ahead is named by its weekday alone in a range ("till Monday"). */
const WEEK_AHEAD = 6;

/** Days from the call's clock to this date (0..WEEK_AHEAD), or -1 when unknown or further away. */
function daysAhead(now: Date | undefined, day: number, month: number): number {
  if (!now) return -1;
  for (let o = 0; o <= WEEK_AHEAD; o++) {
    const d = dayInfo(now, o);
    if (d.day === day && d.month === month) return o;
  }
  return -1;
}

const EN_DATE = String.raw`(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sun|Mon|Tue|Wed|Thu|Fri|Sat),\s(\d{1,2})\s(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s\(([^()\d]+)\))?`;
const EN_DATE_NC = String.raw`(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sun|Mon|Tue|Wed|Thu|Fri|Sat),\s\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s\([^()\d]+\))?`;
const HI_WEEKDAYS = "रविवार|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार";
const HI_DATE = String.raw`(${HI_WEEKDAYS}),\s(\d{1,2})\s(${HI_MONTHS.join("|")})(?:\s\(([^()\d]+)\))?`;
const HI_DATE_NC = String.raw`(?:${HI_WEEKDAYS}),\s\d{1,2}\s(?:${HI_MONTHS.join("|")})(?:\s\([^()\d]+\))?`;

interface DateParts {
  weekday: string;
  day: number;
  month: number;
  rel: string;
}

function enParts(m: string, lang: Lang, now?: Date): DateParts {
  const [, wd, dd, mon, rel] = new RegExp(EN_DATE).exec(m)!;
  const day = Number(dd);
  const month = EN_MONTH_INDEX[mon];
  return { weekday: DAYS[wd.slice(0, 3)] ?? wd, day, month, rel: rel?.trim() || relativeFor(now, day, month, lang) };
}

function hiParts(m: string, now?: Date): DateParts {
  const [, wd, dd, mon, rel] = new RegExp(HI_DATE, "u").exec(m)!;
  const day = Number(dd);
  const month = HI_MONTHS.indexOf(mon) + 1;
  return { weekday: wd, day, month, rel: rel?.trim() || relativeFor(now, day, month, "hi") };
}

/** One end of a spoken range: "tomorrow", "Monday" (this week), else the full spoken date. */
function rangeEnd(d: DateParts, lang: Lang, now: Date | undefined, full: (d: DateParts) => string): string {
  if (d.rel) return d.rel;
  return daysAhead(now, d.day, d.month) >= 0 ? d.weekday : full(d);
}

/**
 * How a date is said. A relative day keeps its weekday and drops the number ("tomorrow, Saturday"):
 * that is how people say it and it can't come out as "two six". English names other days with an
 * ordinal ("Monday the twenty-eighth", the month only when it isn't this month). Hinglish and Hindi
 * name a day this week by its weekday alone (bookings are at most a few days out), a later one with
 * the number (Hinglish as an ordinal, "5th January"; Hindi as digits, which Sarvam reads as Hindi
 * numbers). Tamil: relative word first, its own date order.
 */
function fullDate(d: DateParts, lang: Lang, now?: Date): string {
  if (lang === "en") {
    if (d.rel) return `${d.rel}, ${d.weekday}`;
    const ofMonth = now && dayInfo(now, 0).month !== d.month ? ` of ${MONTH_FULL[d.month - 1]}` : "";
    return `${d.weekday} the ${ORDINAL[d.day] ?? d.day}${ofMonth}`;
  }
  if (d.rel) return `${d.rel}, ${d.weekday}`;
  if (daysAhead(now, d.day, d.month) >= 0) return d.weekday;
  if (lang === "hinglish") return `${d.weekday}, ${d.day}${ordinalSuffix(d.day)} ${MONTH_FULL[d.month - 1]}`;
  return `${d.weekday} ${d.day} ${HI_MONTHS[d.month - 1]}`;
}

function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

/** Template dates ("Sat, 26 Dec", "Saturday, 26 Dec (tomorrow)", "शनिवार, 26 दिसंबर (कल)") as they are said on the phone. */
function speakDates(t: string, lang: Lang, now?: Date): string {
  if (lang === "en" || lang === "hinglish") {
    const full = (d: DateParts) => fullDate(d, lang, now);
    // Ranges first: "between tomorrow and Monday", "kal se Monday tak".
    const range =
      lang === "en"
        ? new RegExp(String.raw`\b(between|from) (${EN_DATE_NC}) (and|till|to) (${EN_DATE_NC})`, "g")
        : new RegExp(String.raw`(${EN_DATE_NC}) se (${EN_DATE_NC}) tak\b`, "g");
    t = t.replace(range, (...m: string[]) =>
      lang === "en"
        ? `${m[1]} ${rangeEnd(enParts(m[2], lang, now), lang, now, full)} ${m[3]} ${rangeEnd(enParts(m[4], lang, now), lang, now, full)}`
        : `${rangeEnd(enParts(m[1], lang, now), lang, now, full)} se ${rangeEnd(enParts(m[2], lang, now), lang, now, full)} tak`,
    );
    t = t.replace(new RegExp(EN_DATE, "g"), (m) => full(enParts(m, lang, now)));
    if (lang === "en") t = t.replace(/\bon (today|tomorrow|day after tomorrow)\b/g, "$1");
    return capitalAfterStop(t);
  }
  if (lang === "hi") {
    const full = (d: DateParts) => fullDate(d, lang, now);
    t = t.replace(new RegExp(String.raw`(${HI_DATE_NC}) से (${HI_DATE_NC}) तक`, "gu"), (_m, a: string, b: string) => `${rangeEnd(hiParts(a, now), lang, now, full)} से ${rangeEnd(hiParts(b, now), lang, now, full)} तक`);
    return t.replace(new RegExp(HI_DATE, "gu"), (m) => full(hiParts(m, now)));
  }
  const re = new RegExp(
    String.raw`(\d{1,2})\s(${TA_MONTHS.join("|")})(?:,\s(ஞாயிறு|திங்கள்|செவ்வாய்|புதன்|வியாழன்|வெள்ளி|சனி)(?:\s\(([^()\d]+)\))?|\s\((ஞாயிறு|திங்கள்|செவ்வாய்|புதன்|வியாழன்|வெள்ளி|சனி)\))`,
    "gu",
  );
  t = t.replace(re, (_m, dd: string, mon: string, wd1?: string, rel?: string, wd2?: string) => {
    const month = TA_MONTHS.indexOf(mon) + 1;
    const r = rel?.trim() || relativeFor(now, Number(dd), month, lang);
    const wd = wd1 ?? wd2;
    // Same as Hindi: the relative word and the weekday, or the weekday alone this week; digits only further out.
    if (r) return `${r}, ${wd}`;
    return daysAhead(now, Number(dd), month) >= 0 ? `${wd}` : `${Number(dd)} ${mon}, ${wd}`;
  });
  return t.replace(/(இன்று|நாளை), \S+ முதல்/gu, "$1 முதல்");
}

/** "Ho gaya! kal, ..." -> "Ho gaya! Kal, ...": a relative day that now opens a sentence. */
function capitalAfterStop(t: string): string {
  return t.replace(/(^|[.!?]\s+)(today|tomorrow|day after tomorrow|aaj|kal|parso)\b/g, (_m, a: string, w: string) => a + w.charAt(0).toUpperCase() + w.slice(1));
}

/** The AWB tail in any template form, with the bracket or comma that carries it. */
function dropAwb(t: string): string {
  const tail = String.raw`AWB\s*(?:ending\s*)?(?:\.\.\.|…)?\s*[A-Z0-9]{3,8}\b`;
  return t
    .replace(new RegExp(String.raw`\s*\(${tail}\)`, "g"), "")
    .replace(new RegExp(String.raw`,\s*${tail}(?=\))`, "g"), "")
    .replace(new RegExp(String.raw`,?\s*${tail}`, "g"), "");
}

const URL_RE = /https?:\/\/\S+/;
// Emoji with their modifiers, joiners and variation selectors. ZWJ/ZWNJ inside Indic words are
// left alone: only a joiner that links two pictographs is part of the match.
const EMOJI_RE =
  /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D(?:\p{Extended_Pictographic}))*\uFE0F?/gu;
const KEYCAP_RE = /([0-9#*])\uFE0F?\u20E3/gu;

function spellDigits(digits: string): string {
  return digits.split("").join(" ");
}

function rupees(amount: string, lang: Lang, tamilAccusative: boolean): string {
  const n = amount.replace(/,/g, "").replace(/\.0+$/, "");
  switch (lang) {
    case "hinglish":
      return `${n} rupaye`;
    case "hi":
      return `${n} रुपये`;
    case "ta":
      return `${n} ${tamilAccusative ? "ரூபாயை" : "ரூபாய்"}`;
    default:
      return `${n} ${n === "1" ? "rupee" : "rupees"}`;
  }
}

/** Chat instructions ("Reply Yes", "likhiye", "send") rephrased for a phone call. */
function chatVerbsToVoice(t: string, lang: Lang): string {
  switch (lang) {
    case "en":
      return t
        .replace(/\bReply\s+Yes\b/g, "Say yes")
        .replace(/\breply\s+'([^']+)'/g, "say $1")
        .replace(/\breply in\b/g, "speak in")
        .replace(/\breply here\b/g, "reply on chat")
        .replace(/\b(Please|please|Could you|could you)( also)? send\b/g, "$1$2 tell me");
    case "hinglish":
      return t.replace(/\blikhiye\b/g, "boliye").replace(/\bbhej dijiye\b/g, "bata dijiye");
    case "hi":
      return t.replace(/लिखें/g, "बोलें").replace(/भेज दीजिए/g, "बता दीजिए").replace(/भेजें/g, "बताएँ");
    case "ta":
      return t
        .replace(/இந்த உரையாடலை எங்கள் டெலிவரி குழுவில் ஒருவரிடம் ஒப்படைத்துவிட்டோம்\. அவருடைய பதில் இதே உரையாடலில் வரும்\./g, "இதை எங்கள் டெலிவரி குழுவில் ஒருவரிடம் ஒப்படைத்துவிட்டோம். அவர் உங்களைத் தொடர்பு கொள்வார்.")
        .replace(/ நீங்களும் தொடர்பு கொள்ளலாம்: .*$/g, "")
        .replace(/பதிலளியுங்கள்/g, "சொல்லுங்கள்")
        .replace(/எழுதுங்கள்/g, "சொல்லுங்கள்")
        .replace(/அனுப்புங்கள்/g, "சொல்லுங்கள்");
  }
}

export function toSpeakable(text: string, lang: Lang, opts: SpeakOptions = {}): string {
  let t = text.replace(/\r\n?/g, "\n");

  // Known template sentences in their spoken wording, then the AWB (unless asked for) and dates.
  t = spokenPhrases(t, lang, opts.reasonCode);
  if (!opts.keepAwb) t = dropAwb(t);
  t = speakDates(t, lang, opts.now);

  // A link can't be read out; it is already in the customer's chat, so say that instead.
  const lines = t.split("\n");
  if (lines.some((l) => URL_RE.test(l))) {
    const kept = lines.filter((l) => !URL_RE.test(l));
    // Unless the reply already says a link is on its way ("You'll receive a payment link shortly").
    if (!/\blink\b|लिंक|லிங்க்/i.test(kept.join(" "))) kept.push(LINK_IN_CHAT[lang]);
    t = kept.join("\n");
  }

  // Formatting and emoji.
  t = t.replace(KEYCAP_RE, "$1").replace(EMOJI_RE, "").replace(/\uFE0F/g, "");
  t = t.replace(/\*\*|__|`/g, "").replace(/^\s*(?:[-*•]|#+)\s+/gm, "");

  // Clock times and codes in brackets ("evening (4–8 PM)", "(12 baje tak)") make a
  // spoken sentence long and hard to follow; the slot name alone is enough on a call.
  t = t.replace(/\s*\(([^()]*\d[^()]*)\)/g, (m, inner: string) => (/\bAWB\b/.test(inner) ? m : ""));

  // Yes/no hints in brackets ("(Yes / No)", '("हाँ" / "नहीं")') are for tapping, not speaking.
  t = t.replace(/\s*\(\s*["“]?(?:Yes|Haan|हाँ|ஆம்)["”]?\s*\/\s*[^)]*\)/g, "");

  // Phone numbers: digit by digit, in their groups.
  t = t.replace(/\b(\d{4})-(\d{3})-(\d{4})\b/g, (_m, a: string, b: string, c: string) => `${spellDigits(a)}, ${spellDigits(b)}, ${spellDigits(c)}`);
  t = t.replace(/(?<![\d₹])(?:\+91[\s-]?)?([6-9]\d{4})\s?(\d{5})\b/g, (_m, a: string, b: string) => `${spellDigits(a)}, ${spellDigits(b)}`);

  // AWB tail: "AWB ending 55D3", "AWB ...1234", "AWB …4E0B" -> each character read out.
  t = t.replace(/\bAWB\s*(?:ending\s*)?(?:\.\.\.|…)?\s*([A-Z0-9]{3,8})\b/g, (_m, d: string) => `A W B ${lang === "en" ? "ending " : ""}${spellDigits(d)}`);

  // Pincodes (any other standalone 6-digit number), digit by digit. Amounts are not touched.
  t = t.replace(/(?<![₹\d,.]|Rs\.?\s?)\b(\d{6})\b(?![,.]\d)/g, (_m, d: string) => spellDigits(d));

  // Money.
  t = t.replace(/(?:₹|\bRs\.?\s?|\bINR\s?)\s?(\d[\d,]*(?:\.\d+)?)(-ஐ)?/g, (_m, n: string, acc?: string) => rupees(n, lang, !!acc));

  // Number ranges "12–4" -> "12 to 4"; any other dash is a pause.
  t = t.replace(/(\d)\s*[–-]\s*(\d)/g, `$1 ${TO[lang]} $2`);
  t = t.replace(/\s+[–—]\s+|—/g, ", ");
  t = t.replace(/(\d)-(?=\p{L})/gu, "$1 ");

  // English date and slot abbreviations.
  if (lang === "en" || lang === "hinglish") {
    t = t.replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?!\.?\w)/g, (m) => MONTHS[m]);
    t = t.replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat),/g, (m) => `${DAYS[m.slice(0, 3)]},`);
    t = t.replace(/\b(house|flat)\s+no\./gi, "$1 number").replace(/\bno\.(?=\s+aur\b)/g, "number");
  }

  // "house/flat" -> "house or flat" (letters on both sides only, so "12/4" stays).
  t = t.replace(/([\p{L}\p{M}])\s*\/\s*(?=\p{L})/gu, `$1 ${OR[lang]} `);

  t = chatVerbsToVoice(t, lang);

  // A colon is a list on screen and a dead stop in speech: "What time suits you: morning or evening?"
  // and "reach us at: X" read better as one sentence.
  t = t.replace(/:\s+(?=[^.?!:।\n]*\?)/g, ", ").replace(/(\bat|sakte hain|सकते हैं):\s+/g, "$1 ");

  // Quotes and brackets read as pauses.
  t = t.replace(/["“”]/g, "").replace(/(^|[\s(])'([^']+)'(?=[\s).,!?।]|$)/g, "$1$2");
  t = t.replace(/\s*\(([^()]*)\)/g, ", $1,");
  t = t.replace(/\.\.\.|…/g, " ");

  // Line breaks become sentence breaks.
  t = t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i, all) => (i < all.length - 1 && !/[.!?।:,]$/.test(l) ? `${l}.` : l))
    .join(" ");

  // Tidy the punctuation the rewrites left behind.
  return t
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?।:])/g, "$1")
    .replace(/,(?:\s*,)+/g, ",")
    .replace(/,([.!?।])/g, "$1")
    .replace(/([.!?।]),/g, "$1")
    .replace(/:\s*([.!?।])/g, "$1")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    // Two chat verbs that both became "say" ("எழுதுங்கள்) அனுப்புங்கள்" -> "சொல்லுங்கள், சொல்லுங்கள்"): say it once.
    .replace(/(?<![\p{L}\p{M}])([\p{L}\p{M}]{3,}),?\s+\1(?=[\s.!?।,]|$)/gu, "$1")
    .trim();
}

/** Strips the chat greeting ("Hi Priya! 👋 This is Dellivery.") so the call opening isn't doubled. */
export function stripChatGreeting(text: string): string {
  let t = text.trim();
  const greeting = /^(?:Hi|Hello|Namaste|नमस्ते|வணக்கம்)(?=[\s,!])[^.!?।,]*[.!?।,]\s*(?:\p{Extended_Pictographic}\uFE0F?\s*)*/u;
  const intro = /^(?:This is Dellivery\.|Yeh Dellivery ka message hai\.|यह Dellivery की ओर से संदेश है।|இது Dellivery-யிலிருந்து வரும் செய்தி\.)\s*/u;
  t = t.replace(greeting, "");
  t = t.replace(intro, "");
  return t.trim();
}
