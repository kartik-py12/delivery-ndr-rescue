// The conductor's guard: every action the model asks for, and every reply it writes, passes here
// before it can change state or reach the customer. See contract.ts for the hard rules.
//
// Strict where it protects the customer (a write needs a live read-back and a clear yes; only days
// code computed; no promises; the customer's language and script), permissive where strictness would
// only make the agent robotic (a resigned "kar do bhai" or an annoyed "are you dumb, yes book it" is
// still a yes; a long reply is trimmed at a sentence, not refused; a missing read-back is appended).
//
// Pure and deterministic: reads the clock only from ctx.now and never mutates the state it is given.

import type { AgentContext, AgentPorts, Lang, PendingAction, Slot } from "../types";
import type { BookableDay, GuardCode, GuardContext, GuardVerdict, ModelAction } from "./contract";
import { matchBlockedPhrase, openQuestionText } from "../engine";
import { findForbiddenPromises } from "../guard";
import { isCompleteLine1 } from "../nlu";
import { isHedge, isOptOut } from "../nlu/intents";
import { countDevanagari, countTamil, NA, NB, normalizeDigits } from "../nlu/text";
import { hinglishMarkerCount } from "../nlu/lang";
import { applyOverride, type OverrideVars, type TemplateKey } from "../overrides";
import * as T from "../templates";
import { dayInfo, dayRulesFor, openSlots, SLOT_LEAD_MIN, SLOTS, type DayProblem, type DayRules } from "../time";

// ================================================================ small helpers

const DAY_MS = 24 * 60 * 60 * 1000;
const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Longest reply the model may send: a WhatsApp message, or one or two spoken sentences. */
export const REPLY_CAP = { chat: 600, voice: 260 } as const;

const onCall = (ctx: AgentContext): boolean => ctx.channel === "voice";
const rules = (ctx: AgentContext): DayRules => dayRulesFor(ctx.brandConfig);

function allowedAction(ctx: AgentContext, a: "reattempt" | "address_update" | "prepaid" | "rto"): boolean {
  return ctx.brandConfig.allowedActions?.[a] !== false;
}

function persona(ctx: AgentContext, lang: Lang): T.Persona {
  // First name only, never the full name (same as the rules engine).
  const name = (ctx.customerFirstName || "").trim().split(/\s+/)[0] || "";
  return {
    lang,
    tone: ctx.brandConfig.tone ?? "friendly",
    name,
    item: ctx.itemName || "order",
    brand: ctx.brandConfig.displayName || ctx.brand,
    awb4: (ctx.awb || "").slice(-4),
    amount: ctx.codAmount,
    ops: T.opsContactFor(ctx.brandConfig.opsContact, lang),
  };
}

/** Days from today (IST) to a YYYY-MM-DD date; null when the string is not a real date. */
function offsetOf(now: Date, date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  const today = dayInfo(now, 0);
  return Math.round((t - Date.UTC(today.year, today.month - 1, today.day)) / DAY_MS);
}

/** "Sunday 27 Dec", for feedback to the model (always English). */
function enDay(now: Date, offset: number, short = false): string {
  const d = dayInfo(now, offset);
  const wd = EN_DAYS[d.weekday];
  return `${short ? wd.slice(0, 3) : wd} ${d.day} ${EN_MONTHS[d.month - 1]}`;
}

/** The pending change's day as an offset from today (from its date, so a conversation past midnight stays right). */
function pendingOffset(now: Date, p: Extract<PendingAction, { type: "reattempt" }>): number {
  return offsetOf(now, p.date) ?? p.dayOffset;
}

/** On a call: "Saturday, 26 Dec (tomorrow)" -> "Saturday, 26 Dec, tomorrow" (no brackets spoken). */
function unbracket(s: string): string {
  return s.replace(/\s*\(([^()]*)\)/g, ", $1");
}

/** Emoji, skin tones, variation selectors and joiners: never spoken. */
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu;

function tpl(ctx: AgentContext, lang: Lang, key: TemplateKey, fallback: string, vars: OverrideVars = {}): string {
  const p = persona(ctx, lang);
  const all: OverrideVars = { name: p.name, brand: p.brand, item: p.item, amount: String(p.amount), ops: p.ops, ...vars };
  return applyOverride(ctx.brandConfig, key, lang, all, fallback).text;
}

// ================================================================ bookable days

/** The days and slots the customer can book right now (window, no Sunday, open slots, brand slots). */
export function bookableDays(g: Pick<GuardContext, "ctx">): BookableDay[] {
  const { ctx } = g;
  if (!allowedAction(ctx, "reattempt")) return [];
  const r = rules(ctx);
  const out: BookableDay[] = [];
  for (let o = 0; o <= r.maxOffset; o++) {
    const slots = openSlots(ctx.now, o, r);
    if (!slots.length) continue;
    out.push({ offset: o, date: dayInfo(ctx.now, o).iso, label: T.dayLabel(ctx.now, o, "en").replace(/\s*\([^)]*\)$/, ""), slots });
  }
  return out;
}

/** "Sat 26 Dec (2026-12-26) morning/afternoon/evening; Mon 28 Dec (2026-12-28) ...": the list the model must pick from. */
function bookableForModel(now: Date, days: BookableDay[]): string {
  if (!days.length) return "none (no day can be booked right now: offer a person from our team instead)";
  return days.map((d) => `${enDay(now, d.offset, true)} (${d.date}) ${d.slots.join("/")}`).join("; ");
}

/** The bookable options as one sentence in the customer's language (a refusal's fallback). */
function bookableOfferText(ctx: AgentContext, days: BookableDay[], lang: Lang): string {
  const voice = onCall(ctx);
  return T.bookableOffer(
    lang,
    days.map((d) => {
      const label = T.dayLabel(ctx.now, d.offset, lang);
      return { day: voice ? unbracket(label) : label, slots: d.slots };
    }),
    voice,
  );
}

// ================================================================ yes, hesitation

/** "Wait", "hold on", "I was talking to someone else", "ruko", "ek minute": not a go-ahead. */
const HESITATION =
  /\b(wait|hold on|hang on|one (sec|second|minute)|just a (sec|second|minute)|talking (to|with) (someone|somebody)|not (talking to|you)|ruko|ruk(o|iye|jao)|ek (minute|min|second|sec)|thoda ruk|abhi nahi|(one|a) moment|thehro|thehriye|theher(o|iye)|zara ruk\w*)\b|रुको|रुकिए|ठहरो|ठहरिए|ज़रा\s*रुक|एक (मिनट|सेकंड|पल)|இருங்க|ஒரு நிமிஷம்|பொறுங்க/iu;

/** "wait", "hold on", "ek minute", "ruko", "இருங்க"...: not a decision yet. */
export function isHesitation(text: string): boolean {
  return HESITATION.test(text ?? "");
}

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

// Words that say yes on their own.
const YES_WORDS = set(`
  yes yess yesss yeah yea yep yup ya yah ok okay okey okie okk okkk kk k sure correct confirm confirmed done
  perfect fine alright allright absolutely definitely proceed right exactly great cool good
  haan haanji hanji han haa ha hn hnn haa jee ji theek thik thikk sahi bilkul chalega pakka
  हाँ हां हा हाँजी हांजी जी ठीक सही बिल्कुल बिलकुल चलेगा पक्का ओके ओक्के यस डन
  sari seri sarri saringa seringa aama aamaa aamam aamanga ama
  ஆம் ஆமா ஆமாம் ஆமாங்க ஓகே ஓக்கே உறுதி சரி சரிங்க சரிதான்
  ⟨yes⟩
`);
// Tamil yes roots that take suffixes (சரிங்க, சரிதான், ஓகேங்க); "சரியா" is a question and handled first.
const YES_PREFIX_TA = ["சரி", "ஆமா", "ஓகே", "ஓக்கே"];

// Phrases that say yes ("book it", "kar do", "புக் பண்ணுங்க"): each counts as one yes.
const YES_PHRASE = new RegExp(
  [
    `${NB}(?:book\\s+(?:it|that|this|karo|kar\\s*do|kardo|kar\\s*dijiye|kar\\s*dijie|pannunga|pannidunga|panunga)|go\\s+ahead|go\\s+for\\s+it|please\\s+do|do\\s+it|lets\\s+do\\s+it|send\\s+it|deliver\\s+it|kar\\s*do|kar\\s*dijiye|kar\\s*dijie|kar\\s*dena|karwa\\s*do|bhej\\s*do|bhejo|deliver\\s+(?:karo|kar\\s*do)|confirm\\s+(?:it|karo|kar\\s*do)|pannunga|pannidunga|panunga|podunga|anuppunga|anupunga)${NA}`,
    `${NB}(?:कर\\s*दो|कर\\s*दीजिए|कर\\s*दीजिये|कर\\s*दें|करवा\\s*दो|भेज\\s*दो|भेज\\s*दीजिए|भेजो|बुक\\s*कर\\w*|डिलीवर\\s*कर\\w*)${NA}`,
    `(?:புக்\\s*பண்ண[\u0B80-\u0BFF]*|பண்ணுங்க[\u0B80-\u0BFF]*|பண்ணிடுங்க[\u0B80-\u0BFF]*|செய்யுங்க[\u0B80-\u0BFF]*|அனுப்புங்க[\u0B80-\u0BFF]*)`,
  ].join("|"),
  "giu",
);

// Allowed around a yes without changing it: names, politeness, the verbs of booking, mild frustration.
const FILLER = set(`
  bro bruh brother man mate dude dear sir madam maam mam boss buddy please pls plz kindly just then so well oh ah uh um umm
  hello hi hey yaar yar bhai bhaiya the that thats this it its is was be will and go ahead do book booked booking
  confirm deliver delivery send proceed thanks thank thankyou you u lets let us all set of course totally sounds sound
  works work nice awesome really for me with now already same i im am ill ive my mine fine good great slot
  kar karo karna kardo do dijiye kijiye dijie dena de dedo ise isko isse ye yeh woh wo vo ho jayega jaega jaayega
  chalo bhej bhejo bhejdo accha achha acha acchha toh to hai hain he bas ab abhi karwa karwado aap tum mujhe hum
  humko sab badhiya badiya mast hojayega hoga
  भाई भैया यार जी तो है हैं बस अब अभी कर करो करना दो दीजिए दीजिये कीजिए दें दे बुक इसे इसको यह ये वो वह हो जाएगा
  चलो भेज भेजो डिलीवर अच्छा प्लीज़ प्लीज कन्फर्म आप तुम मुझे हम सब बढ़िया होगा हेलो
  anna akka da di ma pa thaan than dhaan appo apdiye apadiye pannu nandri romba nallathu
  அண்ணா அக்கா சார் மேடம் ப்ளீஸ் புக் தான் அப்போ அப்ப அப்படியே இது அது நல்லது ரொம்ப நன்றி கன்பார்ம் டெலிவர் டெலிவரி
  ⟨yes⟩ ⟨act⟩
`);
const FILLER_PREFIX_TA = ["பண்ண", "செய்ய", "அனுப்ப"];

// A no in any of our languages. "na" after a request verb is a softener ("kar do na"), not a no.
const NEG_WORDS = set(`
  no nope nah not never dont doesnt didnt cant cannot wont isnt arent wasnt shouldnt wouldnt couldnt havent hasnt aint
  nahi nahin nhi nai na mat galat wrong incorrect cancel stop rehne chhodo chodo nako
  नहीं नही मत ना न गलत ग़लत रहने छोड़ो रद्द
  illa illai ille venam vendam vendaam venaam vena mudiyathu mudiyadhu koodathu
  வேண்டாம் வேணாம் இல்லை இல்ல தவறு முடியாது கூடாது ஆகாது ரத்து
`);
// "சரியில்லை": after a consonant இல்லை is written with the vowel sign (ில்லை).
const NEG_SUFFIX_TA = /(?:வேண்டாம்|வேணாம்|இல்லை|ில்லை|இல்ல|ில்ல|முடியாது|கூடாது|ஆகாது|ாதீங்க|ாதீர்கள்|ாதே)$/u;
const SOFTENER_AFTER = set(`do karo dijiye kijiye dena dedo bhejo bhej kardo दो करो दीजिए कीजिए भेजो दें दे`);

// Conditions and hedges: "yes but evening", "ok if it's before noon", "maybe", "shayad".
const CONDITION_WORDS = set(`
  if unless provided only but however except maybe perhaps probably possibly guess think or
  agar agr lekin magar shayad jab tabhi warna varna
  अगर लेकिन मगर शायद बशर्ते वरना जब
  aana aanaa
  ஆனா ஆனால் ஆனாலும் ஒருவேளை
`);

// Question words (a yes with a question is not settled yet). Rhetorical and insult questions are removed first.
const QUESTION_WORDS = set(`
  what when where why how which who whom whose kya kab kahan kahaan kyun kyon kaise kaun kitna kitne kitni
  क्या कब कहाँ कहां क्यों कैसे कौन कितना कितने कितनी
  enna eppo epo enga yen eppadi yaaru evlo sariya seriya okva
  என்ன எப்போ எப்ப எங்கே எங்க ஏன் எப்படி யார் எவ்வளவு சரியா ஓகேவா
`);

// "Haan bolo", "yes, tell me", "ஜி சொல்லுங்க": I'm listening, not "book it".
const LISTENING_WORDS = set(`bolo boliye bolie batao bataiye bataiye sunao suniye listening tell sollunga solunga बोलो बोलिए बताओ बताइए सुनाओ सुनिए சொல்லுங்க சொல்லுங்கள்`);

// Details that change or add to what was read back: a slot, a day, a time, an address, a payment, a return.
const DETAIL_WORDS = set(`
  morning afternoon evening night noon midnight tonight subah subha dopahar dopehar shaam sham raat
  सुबह दोपहर शाम रात kaalai kalai madhiyam mathiyam maalai malai iravu காலை மதியம் மாலை இரவு
  today tomorrow tmrw tmr tomorow tommorow yesterday aaj kal parso parson parsoon आज कल परसों
  innaiku innaikku naalai naalaiku nalaiku இன்று இன்னைக்கு நாளை நாளைக்கு
  monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat weekend week next
  somvar somvaar mangalvar mangalwar budhvar budhwar guruvar guruwar shukravar shukrawar shanivar shaniwar ravivar raviwar itwar itvaar
  सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार इतवार अगले अगला agle agla
  january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
  जनवरी फ़रवरी फरवरी मार्च अप्रैल जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर
  first second third fourth fifth sixth seventh eighth ninth tenth twenty twentieth thirty thirtieth
  baje बजे pm oclock clock
  address addr pata पता pincode pin landmark online prepaid upi card gpay paytm phonepe cash cod payment pay link
  ऑनलाइन पेमेंट कैश नकद return returned wapas vapas वापस रिटर्न rto
  change different another other else instead dusra doosra dusre doosre बदल बदलो बदलना दूसरा दूसरे
  முகவரி ஆன்லைன் பணம் கேஷ் ரிட்டர்ன் திருப்பி மாத்து மாற்ற வேற வேறு
`);
const DETAIL_PREFIX_TA = ["திங்க", "செவ்வா", "புதன்", "வியாழ", "வெள்ளி", "சனி", "ஞாயிறு", "டிசம்ப", "ஜனவரி", "மணி", "நாளை", "இன்று"];

// Words of languages we don't serve: "Ja, alles gut" is speech-to-text hearing German, never a yes.
const FOREIGN_WORDS = set(`ja jawohl nein alles gut danke bitte oui non merci bien bueno vale claro gracias sí obrigado sim não nao nyet spasibo`);

// Removed before anything else is read.
const NEUTRAL: RegExp[] = [
  // "No problem", "koi baat nahi": not a no (and not a yes either).
  /\b(no problem|not a problem|no issues?|no worries|don'?t worry|koi baat nahi|koi dikkat nahi|koi problem nahi|chinta mat karo|tension mat lo)\b|कोई बात नहीं|कोई दिक्कत नहीं|चिंता मत करो|பரவாயில்லை|பிரச்சனை இல்லை/giu,
  // Resigned: "if you say so", "tum bol rahe ho to", "jaisa aap kaho".
  /\b(if you say so|as you (say|wish)|whatever you say|jaisa (aap|tum) (bolo|kaho|kahein|theek samjho)|(tum|aap) (bol|keh|kah) (rahe|rahi) (ho|hain|hai)( to| toh)?)\b|(तुम|आप)\s*(बोल|कह)\s*(रहे|रही)\s*(हो|हैं)(\s*तो)?|जैसा\s*(आप|तुम)\s*(कहें|बोलें|कहो|बोलो|ठीक\s*समझें)/giu,
  // Rhetorical: "what else can I say?", "aur kya bolunga?", "और क्या बोलूंगा?" (question mark included).
  /\b(what else (can|do|would|should) i (say|do)|what (choice|option) do i have|i have no (choice|option)|aur kya (bolungi|bolunga|bolun|bolu|kahunga|kahun|kahu|karun|karu))\b\s*\??|(और|अब)\s*क्या\s*(बोलूंगा|बोलूँगा|बोलूंगी|बोलूं|बोलूँ|बोलू|कहूंगा|कहूं|कहूँ|करूंगा|करूं|करूँ)\s*\??/giu,
  // Frustration questions: "are you dumb (or what)?", "pagal ho kya?" (the rest of the message still counts).
  /\b((are|r) (you|u) (dumb|stupid|mad|crazy|deaf|nuts|insane|serious|kidding( me)?)( or what)?|can'?t you (hear|understand)( me)?|how many times|(tu|tum|aap) pagal (ho|hai)( kya)?|pagal (ho|hai) kya)\b\s*\??|(तू|तुम|आप)?\s*पागल\s*(हो|है)\s*क्या\s*\??|बहरे\s*हो\s*क्या\s*\??/giu,
  // Greetings and "right now" carry a slot or yes word that means nothing here.
  /\bgood (morning|afternoon|evening|night)\b/giu,
];
const WHY_NOT = /\b(why not|kyun nahi|kyon nahi|kyu nahi)\b|क्यों\s*नहीं/giu;

export type YesWhy = "yes" | "empty" | "hesitation" | "hedge" | "foreign" | "question" | "negation" | "condition" | "listening" | "detail" | "noise" | "no_yes_word";

/** Pending details the customer may repeat inside a yes ("haan, Saturday evening theek hai"). */
interface Allow {
  words: Set<string>;
  prefixes: string[];
}
const NO_ALLOW: Allow = { words: new Set(), prefixes: [] };

function tokens(s: string): string[] {
  return s
    .replace(/['’`]/g, "")
    .split(/[^\p{L}\p{M}\p{N}⟨⟩]+/u)
    .filter(Boolean);
}

const isTamil = (tok: string) => /[\u0B80-\u0BFF]/.test(tok);
const startsWithAny = (tok: string, list: string[]) => list.some((p) => tok.startsWith(p));

/** The reading behind isClearYes, with the reason when it is not a yes (for the guard's feedback). */
// A yes, then a separate remark about something else ("ya send it. and your delivery guy didn't even
// call me"): the remark doesn't undo the yes. A later sentence that turns back ("yes. actually no",
// "yes. not tomorrow") or carries a detail (day, slot, time, payment, pincode), a condition or another
// yes still needs a fresh read. A bare number in a remark ("he left in 10 seconds") is not a detail.
const TURN_BACK = set(`
  no nope nah not nahi nahin nhi na mat wait actually cancel stop but hold
  नहीं नही ना न मत रुको लेकिन
  illa illai venam vendam வேண்டாம் வேணாம் இல்லை இல்ல ஆனா
`);

// Payment words don't change a re-attempt's day or slot: a side question about paying ("can she pay
// by UPI at the door?") after a firm yes doesn't undo the yes.
const PAYMENT_WORDS = set(`
  online prepaid upi card gpay paytm phonepe cash cod payment pay link qr
  ऑनलाइन पेमेंट कैश नकद யுபிஐ ஆன்லைன் பணம் கேஷ்
`);

export function yesReading(text: string, allow: Allow = NO_ALLOW): YesWhy {
  const whole = yesReadingOne(text, allow);
  if (whole === "yes" || whole === "hesitation" || whole === "hedge" || whole === "empty") return whole;
  const sentences = (text ?? "").split(/(?<=[.!?？।])\s+/u).map((x) => x.trim()).filter(Boolean);
  if (sentences.length < 2 || yesReadingOne(sentences[0], allow) !== "yes") return whole;
  // "yes book it. can she pay by upi?": a firm yes (a booking phrase) may be followed by a side
  // question; the booking goes ahead and the model answers the question in the same reply.
  const firm = new RegExp(YES_PHRASE.source, "iu").test(sentences[0].toLowerCase());
  for (const rest of sentences.slice(1)) {
    const asks = /[?？]/.test(rest);
    if (asks && !firm) return whole;
    const toks = tokens(rest.toLowerCase().normalize("NFC"));
    // "but can she pay by UPI?" asks something; "but not Saturday" turns back.
    if (asks && (toks[0] === "but" || toks[0] === "लेकिन" || toks[0] === "and")) toks.shift();
    if (!toks.length) continue;
    if (TURN_BACK.has(toks[0])) return whole;
    const changes = (x: string) => DETAIL_WORDS.has(x) && !(asks && PAYMENT_WORDS.has(x));
    if (toks.some((x) => !allow.words.has(x) && (changes(x) || CONDITION_WORDS.has(x) || (!asks && QUESTION_WORDS.has(x)) || YES_WORDS.has(x) || FOREIGN_WORDS.has(x) || /\d{6}/.test(normalizeDigits(x))))) return whole;
  }
  return "yes";
}

// "ok", "sure": also how people say "I'm listening" before a question, so alone they are not the yes.
const SOFT_YES = set(`ok okay okey okie okk okkk kk k sure fine good right alright allright great cool ji jee जी ओके ओक्के ஓகே ஓக்கே`);

/**
 * A stated yes, then a question about something other than the day, slot, address or a condition.
 * Only consulted when the model already answered "confirm": it checks facts, not meaning.
 */
export function yesWithSideQuestion(text: string, allow: Allow = NO_ALLOW): boolean {
  const parts = (text ?? "").normalize("NFC").split(/(?<=[.!?？।,;])\s+/u).map((x) => x.trim()).filter(Boolean);
  let n = 0;
  while (n < parts.length && yesReadingOne(parts[n], allow) === "yes") n++;
  if (n === 0 || n === parts.length) return false;
  if (tokens(parts.slice(0, n).join(" ").toLowerCase()).every((x) => SOFT_YES.has(x))) return false;
  const rest = tokens(parts.slice(n).join(" ").toLowerCase());
  if (["but", "and", "लेकिन", "lekin"].includes(rest[0])) rest.shift();
  if (!rest.length || TURN_BACK.has(rest[0])) return false;
  const last = rest[rest.length - 1];
  if (last === "na" || last === "ना") rest.pop(); // "UPI chalega na?"
  return !rest.some(
    (x) =>
      !allow.words.has(x) &&
      ((DETAIL_WORDS.has(x) && !PAYMENT_WORDS.has(x)) ||
        CONDITION_WORDS.has(x) ||
        NEG_WORDS.has(x) ||
        FOREIGN_WORDS.has(x) ||
        /\p{N}/u.test(normalizeDigits(x)) ||
        (isTamil(x) && (NEG_SUFFIX_TA.test(x) || startsWithAny(x, DETAIL_PREFIX_TA)))),
  );
}

function yesReadingOne(text: string, allow: Allow = NO_ALLOW): YesWhy {
  const raw = (text ?? "").normalize("NFC");
  let t = raw.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  if (!t || !/[\p{L}\p{N}👍✅👌]/u.test(t)) return "empty";
  if (isHesitation(raw)) return "hesitation";
  if (isHedge(raw)) return "hedge";

  t = t
    .replace(/👍|✅|👌|🙏/gu, " ⟨yes⟩ ")
    .replace(WHY_NOT, " ⟨yes⟩ ")
    .replace(/\bright now\b/giu, " now ")
    .replace(/\bday after tomorrow\b/giu, " parso ");
  for (const re of NEUTRAL) t = t.replace(new RegExp(re.source, re.flags), " ");
  if (t.includes("?") || t.includes("？")) return "question";

  // Yes phrases first ("book it", "kar do"), so their words are not read on their own.
  let phraseYes = 0;
  t = t.replace(new RegExp(YES_PHRASE.source, YES_PHRASE.flags), () => {
    phraseYes++;
    return " ⟨act⟩ ";
  });

  const toks = tokens(t);
  if (toks.some((x) => FOREIGN_WORDS.has(x))) return "foreign";
  let yes = phraseYes;
  let others = 0;
  for (let i = 0; i < toks.length; i++) {
    const x = toks[i];
    const allowed = allow.words.has(x) || (isTamil(x) && startsWithAny(x, allow.prefixes));
    if (NEG_WORDS.has(x) || (isTamil(x) && NEG_SUFFIX_TA.test(x))) {
      const softener = (x === "na" || x === "ना") && i > 0 && (SOFTENER_AFTER.has(toks[i - 1]) || toks[i - 1] === "⟨act⟩");
      if (!softener && !allowed) return "negation";
      continue;
    }
    if (QUESTION_WORDS.has(x)) return "question";
    if (CONDITION_WORDS.has(x)) return "condition";
    if (LISTENING_WORDS.has(x)) return "listening";
    if (allowed) continue;
    if (DETAIL_WORDS.has(x) || /\p{N}/u.test(normalizeDigits(x)) || (isTamil(x) && startsWithAny(x, DETAIL_PREFIX_TA))) return "detail";
    if (YES_WORDS.has(x) || (isTamil(x) && startsWithAny(x, YES_PREFIX_TA))) {
      yes++;
      continue;
    }
    if (FILLER.has(x) || (isTamil(x) && startsWithAny(x, FILLER_PREFIX_TA))) continue;
    others++;
  }
  if (yes === 0) return "no_yes_word";
  // A yes buried in a sentence about something else ("okay so the thing is I'm out of town",
  // "alright... I was in a meeting") is a filler word, not an answer: a few other words are fine
  // ("okay, I'll be there"), more than the yes itself carries are not.
  // A strong yes ("yes, book it ...", "हाँ ... ठीक है", "go ahead") may come with a long, friendly
  // explanation ("my neighbour will collect it and pay the cash"): the persona simulator's customers
  // were read back to again and again for that, which sounds like a machine that isn't listening.
  const cap = yes >= 2 ? 12 : Math.min(3, yes + 1);
  if (others > cap) return "noise";
  return "yes";
}

/** A clear yes in English, Hindi, Hinglish or Tamil (script or romanised). Noise and other languages are not. */
export function isClearYes(text: string): boolean {
  return yesReading(text) === "yes";
}

// ================================================================ what a pending change may be called

const SLOT_WORDS: Record<Slot, string[]> = {
  morning: ["morning", "subah", "subha", "सुबह", "kaalai", "kalai", "காலை", "noon"],
  afternoon: ["afternoon", "dopahar", "dopehar", "दोपहर", "madhiyam", "mathiyam", "மதியம்"],
  evening: ["evening", "shaam", "sham", "शाम", "maalai", "malai", "மாலை"],
};
// The slot's own hours and the words around them ("subah 12 baje tak", "shaam 4 se 8", "between 4 and 8"):
// repeating the read-back's window is not a new detail.
const SLOT_HOURS: Record<Slot, string[]> = {
  morning: ["9", "10", "11", "12", "9am", "10am", "11am", "12pm"],
  afternoon: ["12", "1", "2", "3", "4", "12pm", "1pm", "2pm", "3pm", "4pm"],
  evening: ["4", "5", "6", "7", "8", "4pm", "5pm", "6pm", "7pm", "8pm"],
};
const HOUR_WORDS = ["baje", "bje", "बजे", "tak", "तक", "se", "से", "to", "till", "until", "between", "and", "pm", "am", "oclock", "clock", "mani", "மணி", "varai", "வரை"];

const WEEKDAY_WORDS: string[][] = [
  ["sunday", "sun", "ravivar", "raviwar", "itwar", "itvaar", "रविवार", "इतवार", "ஞாயிறு"],
  ["monday", "mon", "somvar", "somvaar", "सोमवार", "திங்கள்", "திங்க"],
  ["tuesday", "tue", "tues", "mangalvar", "mangalwar", "मंगलवार", "செவ்வாய்", "செவ்வா"],
  ["wednesday", "wed", "budhvar", "budhwar", "बुधवार", "புதன்"],
  ["thursday", "thu", "thur", "thurs", "guruvar", "guruwar", "गुरुवार", "வியாழன்", "வியாழ"],
  ["friday", "fri", "shukravar", "shukrawar", "शुक्रवार", "வெள்ளி"],
  ["saturday", "sat", "shanivar", "shaniwar", "शनिवार", "சனி"],
];
const RELATIVE_WORDS: string[][] = [
  ["today", "aaj", "आज", "innaiku", "innaikku", "இன்று", "இன்னைக்கு", "tonight"],
  ["tomorrow", "tmrw", "tmr", "tomorow", "tommorow", "kal", "कल", "naalai", "naalaiku", "nalaiku", "நாளை"],
  ["day after tomorrow", "parso", "parson", "parsoon", "परसों", "நாளைமறுநாள்", "மறுநாள்"],
];
const MONTH_WORDS: string[][] = [
  ["january", "jan", "जनवरी", "ஜனவரி"], ["february", "feb", "फ़रवरी", "फरवरी", "பிப்ரவரி"], ["march", "mar", "मार्च", "மார்ச்"],
  ["april", "apr", "अप्रैल", "ஏப்ரல்"], ["may", "मई", "மே"], ["june", "jun", "जून", "ஜூன்"], ["july", "jul", "जुलाई", "ஜூலை"],
  ["august", "aug", "अगस्त", "ஆகஸ்ட்"], ["september", "sep", "sept", "सितंबर", "செப்டம்பர்"], ["october", "oct", "अक्टूबर", "அக்டோபர்"],
  ["november", "nov", "नवंबर", "நவம்பர்"], ["december", "dec", "दिसंबर", "டிசம்பர்"],
];
const PREPAID_WORDS = ["online", "prepaid", "upi", "pay", "payment", "link", "card", "gpay", "paytm", "phonepe", "ऑनलाइन", "पेमेंट", "भुगतान", "लिंक", "ஆன்லைன்", "செலுத்த", "லிங்க்"];
const RETURN_WORDS = ["return", "returned", "wapas", "vapas", "वापस", "रिटर्न", "rto", "cancel", "रद्द", "ரிட்டர்ன்", "திருப்பி", "ரத்து"];
const ADDRESS_WORDS = ["address", "addr", "pata", "पता", "pincode", "pin", "landmark", "முகவரி"];

function allowFor(now: Date, p: PendingAction, codAmount?: number): Allow {
  const words: string[] = [];
  const prefixes: string[] = [];
  const addTa = (list: string[]) => list.filter(isTamil).forEach((w) => prefixes.push(w));
  switch (p.type) {
    case "reattempt": {
      const off = pendingOffset(now, p);
      const d = dayInfo(now, off);
      words.push(...SLOT_WORDS[p.slot], ...WEEKDAY_WORDS[d.weekday], ...MONTH_WORDS[d.month - 1]);
      addTa(SLOT_WORDS[p.slot]);
      addTa(WEEKDAY_WORDS[d.weekday]);
      addTa(MONTH_WORDS[d.month - 1]);
      if (RELATIVE_WORDS[off]) {
        words.push(...RELATIVE_WORDS[off]);
        addTa(RELATIVE_WORDS[off]);
      }
      words.push(String(d.day), `${d.day}th`, `${d.day}st`, `${d.day}nd`, `${d.day}rd`, "cash", "cod", "नकद", "कैश", "pay", "paying", "payment", "पेमेंट", "rupees", "rs", "रुपये");
      words.push(...SLOT_HOURS[p.slot], ...HOUR_WORDS);
      if (codAmount && codAmount > 0) words.push(String(codAmount));
      break;
    }
    case "prepaid":
      words.push(...PREPAID_WORDS);
      addTa(PREPAID_WORDS);
      break;
    case "rto":
      words.push(...RETURN_WORDS);
      addTa(RETURN_WORDS);
      break;
    case "address_update":
      words.push(...ADDRESS_WORDS, p.pincode, ...tokens(`${p.line1} ${p.landmark ?? ""} ${p.city}`.toLowerCase()));
      addTa(ADDRESS_WORDS);
      break;
  }
  return { words: new Set(words.map((w) => w.toLowerCase())), prefixes };
}

/** A yes to THIS read-back: the customer may repeat its day, slot or payment, but not change them. */
export function isClearYesFor(text: string, now: Date, p: PendingAction, codAmount?: number): boolean {
  return yesReading(text, allowFor(now, p, codAmount)) === "yes";
}

// ================================================================ read-backs

// The chat line that tells the customer how to answer ("Reply Yes to confirm..."): not said on a call.
const CHAT_INSTRUCTION = /\bReply\b|likhiye|लिखें|பதிலளியுங்கள்/u;
const YES_NO_HINT = /\s*\(\s*["“]?(?:Yes|Haan|हाँ|ஆம்)["”]?\s*\/\s*[^)]*\)/g;

function toVoiceReadBack(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const sentences = lines
    .join("\n")
    .split(/(?<=[.?!।])\s+|\n/)
    .map((s) => s.trim())
    .filter((s) => s && !CHAT_INSTRUCTION.test(s))
    // An address read back line by line becomes spoken sentences.
    .map((s) => (/[.?!।:]$/u.test(s) ? s : `${s}.`));
  return unbracket(sentences.join(" ").replace(YES_NO_HINT, ""))
    .replace(EMOJI, "")
    .replace(/:\s*,/g, ":")
    .replace(/\s+/g, " ")
    .trim();
}

/** The canonical read-back question for a pending change, in the language and channel style. */
export function readBackText(g: Pick<GuardContext, "ctx">, pending: PendingAction, lang: Lang): string {
  const { ctx } = g;
  const voice = onCall(ctx);
  let text: string;
  switch (pending.type) {
    case "reattempt": {
      const off = pendingOffset(ctx.now, pending);
      const day = T.dayLabel(ctx.now, off, lang);
      const slot = T.slotLabel(pending.slot, lang, voice);
      text = voice ? T.confirmReattempt(lang, day, slot) : tpl(ctx, lang, "confirm_reattempt", T.confirmReattempt(lang, day, slot), { day, slot });
      break;
    }
    case "address_update":
      text = T.confirmAddress(lang, pending);
      break;
    case "prepaid":
      text = voice ? T.confirmPrepaid(persona(ctx, lang)) : tpl(ctx, lang, "confirm_prepaid", T.confirmPrepaid(persona(ctx, lang)));
      break;
    case "rto":
      text = voice ? T.confirmRto(persona(ctx, lang)) : tpl(ctx, lang, "confirm_rto", T.confirmRto(persona(ctx, lang)));
      break;
  }
  return voice ? toVoiceReadBack(text) : text;
}

/** One line for the model: what is waiting for a yes. */
function describePending(now: Date, p: PendingAction): string {
  switch (p.type) {
    case "reattempt":
      return `a re-attempt on ${enDay(now, pendingOffset(now, p))}, ${p.slot}`;
    case "address_update":
      return `the new address with pincode ${p.pincode}`;
    case "prepaid":
      return "the switch to online payment";
    case "rto":
      return "the return to the brand";
  }
}

// ================================================================ actions

function refuse(code: GuardCode, feedback: string, fallback: string): Extract<GuardVerdict, { ok: false }> {
  return { ok: false, code, feedback, fallback };
}

/** What to say when nothing better is at hand: the open question of the conversation, in `lang`. */
function openQuestion(g: GuardContext, lang: Lang): string {
  try {
    return openQuestionText(g.ctx, { ...g.state, lang });
  } catch {
    return bookableOfferText(g.ctx, g.bookable, lang);
  }
}

const YES_FEEDBACK: Record<YesWhy, string> = {
  yes: "",
  empty: "the message is empty",
  hesitation: "they asked you to wait",
  hedge: "they have not decided yet",
  foreign: "it is not in a language we serve (likely speech-to-text noise)",
  question: "they asked a question: answer it first in one short sentence (if you don't know, say the delivery team or courier will confirm; never invent), then ask again whether to book it",
  negation: "it contains a no",
  condition: "it is a conditional or hedged yes (if / but / maybe)",
  listening: "it means 'go on, I'm listening', not 'book it'",
  detail: "it changes or adds a detail (day, time, address or payment)",
  noise: "the yes word sits inside a sentence about something else",
  no_yes_word: "there is no yes in it",
};

function checkConfirm(g: GuardContext): GuardVerdict {
  const { ctx, state, raw } = g;
  const lang = state.lang;
  const p = state.pending;
  if (state.writeDone)
    return refuse(
      "already_written",
      "A change was already booked in this conversation; any further change goes to a person. Use handoff.",
      T.handoffGeneric(lang, persona(ctx, lang).ops),
    );
  if (!p)
    return refuse(
      "no_pending",
      "Nothing has been read back, so there is nothing to confirm. Propose the change first (propose_reattempt, propose_address, propose_prepaid or propose_return) and read it back.",
      openQuestion(g, lang),
    );
  const rb = readBackText(g, p, lang);
  if (!state.readBackLive)
    return refuse(
      "readback_not_live",
      `Your last message did not end with the read-back of ${describePending(ctx.now, p)}, so a yes now does not count. Propose it again so it is read back, and wait for a yes.`,
      rb,
    );
  if (isHesitation(raw))
    return refuse(
      "hesitation",
      `The customer asked you to wait. Do not confirm. Say there's no rush and ask again about ${describePending(ctx.now, p)}.`,
      `${T.noRush(lang)} ${rb}`,
    );
  const allow = allowFor(ctx.now, p, ctx.codAmount);
  const why = yesReading(raw, allow);
  // The model read the whole message as a yes. A side question next to a stated yes doesn't overrule
  // it ("Yes. Book it. Can I pay by UPI?"), as long as nothing in it touches what was read back.
  if (why !== "yes" && !(why === "question" && !g.strictYes && yesWithSideQuestion(raw, allow)))
    return refuse(
      "not_a_clear_yes",
      `The customer's message is not a clear yes to the read-back of ${describePending(ctx.now, p)}: ${YES_FEEDBACK[why]}. Do not confirm. Answer or acknowledge what they said; if they changed something, propose the new change; otherwise read it back again and wait for a clear yes.`,
      // "Sorry, I didn't get that" only when we really didn't (noise, another language); after a
      // question or an added detail it reads as not listening, so the read-back is said plainly.
      why === "foreign" || why === "no_yes_word" || why === "noise" || why === "empty" ? T.unclear(lang, rb) : rb,
    );
  return { ok: true };
}

function problemOf(code: GuardCode, noSlotsToday: boolean): DayProblem {
  switch (code) {
    case "sunday":
      return "sunday";
    case "beyond_window":
      return "beyond_window";
    case "slot_passed":
      return noSlotsToday ? "day_full" : "slot_passed";
    case "slot_not_offered":
      return "slot_not_offered";
    default:
      return "past_date";
  }
}

function checkReattempt(g: GuardContext, date: string, slot: Slot): GuardVerdict {
  const { ctx, state } = g;
  const lang = state.lang;
  if (!allowedAction(ctx, "reattempt"))
    return refuse("action_not_allowed", `${persona(ctx, "en").brand} does not allow re-attempts here. Offer the other options or a person.`, T.handoffGeneric(lang, persona(ctx, lang).ops));
  const days = g.bookable;
  const hit = days.find((d) => d.date === date);
  if (hit && (SLOTS as string[]).includes(slot) && hit.slots.includes(slot))
    return { ok: true, pending: { type: "reattempt", date: hit.date, slot, dayOffset: hit.offset } };

  const r = rules(ctx);
  const off = offsetOf(ctx.now, date);
  const list = bookableForModel(ctx.now, days);
  const validSlot = (SLOTS as string[]).includes(slot);
  let code: GuardCode;
  let why: string;
  let what: string;
  if (off === null) {
    code = "not_bookable";
    what = `"${String(date)}"`;
    why = "not a date in YYYY-MM-DD";
  } else {
    what = `${enDay(ctx.now, off)}${validSlot ? ` ${slot}` : ""}`;
    if (off < 0) {
      code = "not_bookable";
      why = "that date has passed";
    } else if (off > r.maxOffset) {
      code = "beyond_window";
      why = `we can only book up to ${r.maxOffset} days ahead (last day ${enDay(ctx.now, r.maxOffset)})`;
    } else if (dayInfo(ctx.now, off).weekday === 0) {
      code = "sunday";
      why = "no deliveries on Sundays";
    } else if (!validSlot) {
      code = "slot_not_offered";
      why = `"${String(slot)}" is not a slot (morning, afternoon or evening)`;
    } else if (!r.slots.includes(slot)) {
      code = "slot_not_offered";
      why = `${persona(ctx, "en").brand} only offers ${r.slots.join("/")}`;
    } else if (off === 0) {
      code = "slot_passed";
      why = `today's ${slot} slot is over or too close (a slot closes ${SLOT_LEAD_MIN} minutes before it ends)`;
    } else {
      code = "not_bookable";
      why = "not in the bookable list";
    }
  }
  const noSlotsToday = openSlots(ctx.now, 0, r).length === 0;
  const lead = T.dayProblem(lang, problemOf(code, noSlotsToday), r.maxOffset);
  const fallback = days.length ? `${lead} ${bookableOfferText(ctx, days, lang)}` : `${lead} ${T.handoffGeneric(lang, persona(ctx, lang).ops)}`;
  return refuse(code, `${what}: ${why}. Bookable: ${list}. Explain this simply to the customer and offer only these.`, fallback);
}

const PIN = /^[1-9]\d{5}$/;

async function checkAddress(g: GuardContext, a: Extract<ModelAction, { kind: "propose_address" }>, ports: AgentPorts): Promise<GuardVerdict> {
  const { ctx, state } = g;
  const lang = state.lang;
  const p = persona(ctx, lang);
  if (!allowedAction(ctx, "address_update"))
    return refuse("action_not_allowed", `${persona(ctx, "en").brand} does not allow address changes here. Offer a re-attempt at the same address or a person.`, openQuestion(g, lang));
  const line1 = (a.line1 ?? "").replace(/\s+/g, " ").trim();
  // The city is the delivery city unless the customer named another: never a reason to ask again
  // (held-out CONV142: "which city is this?" asked twice while the pincode settled it).
  const city = ((a.city ?? "").replace(/\s+/g, " ").trim() || ctx.currentAddress.city || "").trim();
  const landmark = (a.landmark ?? "").replace(/\s+/g, " ").trim() || null;
  const pinRaw = normalizeDigits(String(a.pincode ?? "")).replace(/\s+/g, "");
  const missing: T.AddressPiece[] = [];
  if (!isCompleteLine1(line1)) missing.push("line1");
  if (!pinRaw) missing.push("pincode");
  if (missing.length || city.length < 2) {
    const pieces: T.AddressPiece[] = missing.length ? missing : ["line1"];
    const ask = T.askAddressPieces(lang, onCall(ctx) ? pieces.slice(0, 1) : pieces, false);
    const parts = [...missing.map((m) => (m === "line1" ? "house/flat number and street" : "6-digit pincode")), ...(city.length < 2 ? ["city"] : [])];
    return refuse("address_incomplete", `The address is incomplete: missing ${parts.join(", ")}. Ask only for what's missing, one thing at a time.`, ask);
  }
  if (!PIN.test(pinRaw))
    return refuse("pincode_invalid", `"${pinRaw}" is not a valid pincode (6 digits, not starting with 0). Ask for the correct pincode.`, T.pincodeInvalid(lang, pinRaw));
  if (state.rejectedPincodes.includes(pinRaw))
    return refuse(
      "pincode_not_serviceable",
      `We already know we can't deliver to ${pinRaw}. Ask for another pincode${allowedAction(ctx, "rto") ? " or offer the return" : ""}.`,
      T.pincodeNotServiceable(p, pinRaw, allowedAction(ctx, "rto")),
    );
  let check: { valid: boolean; serviceable: boolean } | null = state.checkedPincodes[pinRaw] ?? null;
  if (!check) {
    try {
      check = await ports.checkPincode(pinRaw);
    } catch {
      check = null;
    }
  }
  if (!check)
    return refuse(
      "tms_unavailable",
      "The pincode can't be checked right now (our system is down). Don't read the address back; tell the customer our team will confirm it and hand off.",
      T.tmsUnavailable(lang),
    );
  if (!check.valid) return refuse("pincode_invalid", `${pinRaw} is not a real pincode. Ask for the correct one.`, T.pincodeInvalid(lang, pinRaw));
  if (!check.serviceable)
    return refuse(
      "pincode_not_serviceable",
      `We don't deliver to ${pinRaw}. Ask for another pincode${allowedAction(ctx, "rto") ? " or offer the return" : ""}.`,
      T.pincodeNotServiceable(p, pinRaw, allowedAction(ctx, "rto")),
    );
  return { ok: true, pending: { type: "address_update", line1, landmark, city, pincode: pinRaw } };
}

/** A short slug for the return reason (stored and sent to the TMS: no free text). */
function reasonSlug(reason: string): string {
  const s = (reason ?? "")
    .toLowerCase()
    .replace(/<[^>]*>/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return s || "customer_request";
}

/** Checks one action. Async because an address needs a pincode lookup. */
export async function checkAction(g: GuardContext, action: ModelAction, ports: AgentPorts): Promise<GuardVerdict> {
  const { ctx, state } = g;
  const lang = state.lang;
  const proposal = action.kind.startsWith("propose_");
  if (proposal && state.writeDone)
    return refuse(
      "already_written",
      "A change was already booked in this conversation; any further change goes to a person. Use handoff.",
      T.handoffGeneric(lang, persona(ctx, lang).ops),
    );
  switch (action.kind) {
    case "none":
    case "handoff":
    case "opt_out":
    case "close":
      return { ok: true };
    case "confirm":
      return checkConfirm(g);
    case "propose_reattempt":
      return checkReattempt(g, action.date, action.slot);
    case "propose_address":
      return checkAddress(g, action, ports);
    case "propose_prepaid":
      if (!allowedAction(ctx, "prepaid") || !(ctx.codAmount > 0))
        return refuse(
          "action_not_allowed",
          ctx.codAmount > 0 ? `${persona(ctx, "en").brand} does not allow switching to online payment. Offer delivery with cash.` : "This order has nothing to pay on delivery, so there is nothing to switch.",
          T.prepaidNotAvailable(lang),
        );
      return { ok: true, pending: { type: "prepaid" } };
    case "propose_return":
      if (!allowedAction(ctx, "rto"))
        return refuse("action_not_allowed", `${persona(ctx, "en").brand} does not allow returns here. Offer a re-attempt or a person.`, openQuestion(g, lang));
      return { ok: true, pending: { type: "rto", reason: reasonSlug(action.reason) } };
    default:
      return refuse("not_bookable", "Unknown action. Use one of the listed actions.", openQuestion(g, lang));
  }
}

// ================================================================ replies

const LANG_NAME: Record<Lang, string> = {
  en: "English (Roman script)",
  hinglish: "Hinglish (Hindi in Roman script)",
  hi: "Hindi in Devanagari script",
  ta: "Tamil in Tamil script",
};

/** Letters of the reply by script, leaving out names we keep in Latin (brand, item, AWB, placeholders, links). */
function scriptCounts(ctx: AgentContext, text: string, extra: string[] = []): { latin: number; deva: number; tamil: number } {
  let t = text.replace(/https?:\/\/\S+/g, " ").replace(/<[A-Z_]+\d*>/g, " ");
  const keep = [ctx.brandConfig.displayName, ctx.brand, ctx.itemName, ctx.awb, ctx.customerFirstName, "Dellivery", "AWB", "OTP", "UPI", "COD", "SMS", "WhatsApp", "PM", "AM", "OK", ...extra]
    .filter((x): x is string => !!x && x.trim().length > 0)
    .sort((a, b) => b.length - a.length);
  for (const k of keep) t = t.split(k).join(" ");
  return { latin: (t.match(/[A-Za-z]/g) ?? []).length, deva: countDevanagari(t.replace(/[\u0964\u0965\u0966-\u096F]/g, "")), tamil: countTamil(t) };
}

function scriptOk(ctx: AgentContext, text: string, lang: Lang, extra: string[] = []): boolean {
  const { latin, deva, tamil } = scriptCounts(ctx, text, extra);
  const letters = latin + deva + tamil;
  if (letters === 0) return true;
  switch (lang) {
    case "hi":
      return tamil === 0 && deva / letters >= 0.5;
    case "ta":
      return deva === 0 && tamil / letters >= 0.5;
    default:
      return (deva + tamil) / letters <= 0.05;
  }
}

/**
 * Hinglish and English share an alphabet, so the script check can't tell them apart. A Hinglish turn
 * whose reply has no Hindi word at all is English (dev CONV259: "Got it: ... Shall I update your
 * address with this?" in a Hinglish chat). Address words and names don't count either way.
 */
function englishForHinglish(text: string, lang: Lang, extra: string[]): boolean {
  if (lang !== "hinglish") return false;
  let t = text;
  for (const k of [...extra].sort((a, b) => b.length - a.length)) if (k) t = t.split(k).join(" ");
  const { markers, words } = hinglishMarkerCount(t);
  return words >= 6 && markers === 0;
}

function hasWord(text: string, words: string[]): boolean {
  const lower = text.toLowerCase();
  return words.some((w) => {
    const e = w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Tamil words take suffixes (சனிக்கிழமை, மாலையில்): match the start of a word only.
    return new RegExp(isTamil(w) ? `${NB}${e}` : `${NB}${e}${NA}`, "u").test(lower);
  });
}

/** Does the reply name the change being proposed (day and slot, amount, return, pincode), in any language? */
function namesProposal(now: Date, text: string, p: PendingAction): { ok: boolean; contradicts: boolean } {
  const digits = normalizeDigits(text);
  switch (p.type) {
    case "reattempt": {
      const off = pendingOffset(now, p);
      const d = dayInfo(now, off);
      const dayNum = new RegExp(`(?<!\\d)${d.day}(?!\\d)`).test(digits);
      const dayOk = hasWord(text, WEEKDAY_WORDS[d.weekday]) || (RELATIVE_WORDS[off] ? hasWord(text, RELATIVE_WORDS[off]) : false) || dayNum;
      const slotOk = hasWord(text, SLOT_WORDS[p.slot]);
      // Names another weekday or slot and not ours: appending ours would contradict the reply.
      const otherDay = WEEKDAY_WORDS.some((ws, i) => i !== d.weekday && hasWord(text, ws.filter((w) => isTamil(w) || w.length > 3)));
      const otherSlot = SLOTS.some((s) => s !== p.slot && hasWord(text, SLOT_WORDS[s].filter((w) => w !== "noon")));
      return { ok: dayOk && slotOk, contradicts: (!dayOk && otherDay) || (!slotOk && otherSlot) };
    }
    case "prepaid":
      return { ok: hasWord(text, PREPAID_WORDS), contradicts: false };
    case "rto":
      return { ok: hasWord(text, RETURN_WORDS), contradicts: false };
    case "address_update":
      return { ok: digits.includes(p.pincode), contradicts: false };
  }
}

/** Cuts a reply at the last sentence end that fits; null when even the first sentence is too long. */
function trimToCap(text: string, cap: number): string | null {
  if (text.length <= cap) return text;
  const parts = text.match(/[^.!?।\n]+[.!?।]*[\s\n]*/gu) ?? [];
  let out = "";
  for (const s of parts) {
    if ((out + s).trimEnd().length > cap) break;
    out += s;
  }
  out = out.trim();
  return out.length ? out : null;
}

function replyFallback(g: GuardContext, lang: Lang, proposed?: PendingAction): string {
  if (proposed) return readBackText(g, proposed, lang);
  if (g.state.pending && g.state.readBackLive) return readBackText(g, g.state.pending, lang);
  return openQuestion(g, lang);
}

/**
 * Checks the model's reply text. On a fresh proposal (`proposed`), the reply must read the change
 * back; when it doesn't, the canonical read-back is appended. Returns the reply to send.
 */
export function checkReply(
  g: GuardContext,
  reply: string,
  lang: Lang,
  opts: { proposed?: PendingAction },
): { ok: true; reply: string } | Extract<GuardVerdict, { ok: false }> {
  const { ctx } = g;
  const voice = onCall(ctx);
  let text = String(reply ?? "");
  if (voice) text = text.replace(EMOJI, "").replace(/\s+/g, " ");
  text = text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const fallback = () => replyFallback(g, lang, opts.proposed);

  if (!/[\p{L}\p{N}]/u.test(text)) return refuse("reply_empty", "The reply was empty. Write what to say to the customer.", fallback());

  const promises = findForbiddenPromises(text);
  if (promises.length)
    return refuse(
      "promise_in_reply",
      `The reply promises something we can't (${promises.join(", ")}). Never promise refunds, discounts, compensation, free items, guarantees or exact times. Rewrite it without that.`,
      fallback(),
    );

  // An address read back as the customer typed it stays in Latin letters inside a Hindi or Tamil reply.
  const addressWords = [opts.proposed, g.state.pending, g.state.draft]
    .flatMap((p) => (p && "line1" in p ? [p.line1 ?? "", ...(p.line1 ?? "").split(/,\s*/), p.landmark ?? "", p.city ?? ""] : []))
    .concat([ctx.currentAddress.line1, ctx.currentAddress.city])
    .filter((x) => x && x.trim().length >= 2);
  if (!scriptOk(ctx, text, lang, addressWords) || englishForHinglish(text, lang, addressWords))
    return refuse("reply_wrong_script", `The reply must be in ${LANG_NAME[lang]}, the customer's language; only brand and item names may stay in Latin letters.`, fallback());

  const cap = voice ? REPLY_CAP.voice : REPLY_CAP.chat;
  const trimmed = trimToCap(text, cap);
  if (trimmed === null)
    return refuse(
      "reply_too_long",
      `The reply is too long: keep it under ${cap} characters (${voice ? "one or two short spoken sentences" : "a short WhatsApp message"}).`,
      fallback(),
    );
  text = trimmed;

  if (opts.proposed) {
    const named = namesProposal(ctx.now, text, opts.proposed);
    if (named.contradicts)
      return refuse(
        "reply_missing_readback",
        `The reply names a different day or time than the action (${describePending(ctx.now, opts.proposed)}). The reply must read back exactly what the action proposes.`,
        readBackText(g, opts.proposed, lang),
      );
    if (!named.ok) text = `${text}${voice ? " " : "\n"}${readBackText(g, opts.proposed, lang)}`;
  }
  return { ok: true, reply: text };
}

/** True when the customer's message asks something (a question mark or a question word). */
export function asksQuestion(raw: string): boolean {
  if (/[?？]/.test(raw)) return true;
  return tokens(raw).some((x) => QUESTION_WORDS.has(x));
}

// ================================================================ forced actions

/** Deterministic overrides that win over the model: STOP words, brand blocked phrases. */
export function forcedAction(g: GuardContext): ModelAction | null {
  const raw = g.raw ?? "";
  if (isOptOut(raw)) return { kind: "opt_out" };
  if (matchBlockedPhrase(raw, g.ctx.brandConfig.blockedPhrases) !== null) return { kind: "handoff", reason: "blocked_phrase" };
  return null;
}

