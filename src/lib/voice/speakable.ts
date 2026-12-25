// Turns a chat reply into text a TTS voice can read aloud naturally. The chat templates are written
// for a screen: emoji, line breaks, "₹649", "house/flat no.", "Reply Yes", pincodes as one number.
// Read aloud those sound wrong, so this rewrites them per language. Devanagari and Tamil stay as is.
// Pure and deterministic: the same reply always produces the same speech.

import type { Lang } from "@/lib/brands/config";
import { LINK_IN_CHAT } from "./lines";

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
      return t.replace(/பதிலளியுங்கள்/g, "சொல்லுங்கள்").replace(/எழுதுங்கள்/g, "சொல்லுங்கள்").replace(/அனுப்புங்கள்/g, "சொல்லுங்கள்");
  }
}

export function toSpeakable(text: string, lang: Lang): string {
  let t = text.replace(/\r\n?/g, "\n");

  // A link can't be read out; it is already in the customer's chat, so say that instead.
  const lines = t.split("\n");
  if (lines.some((l) => URL_RE.test(l))) {
    const kept = lines.filter((l) => !URL_RE.test(l));
    kept.push(LINK_IN_CHAT[lang]);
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
