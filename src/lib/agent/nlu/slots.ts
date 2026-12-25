// Day and time-slot extraction in English, Hinglish, Hindi and Tamil.
// Returns the LAST day and slot mentioned, so "kal nahi, parso shaam" resolves to parso/evening.

import type { Slot } from "@/lib/tms/types";
import { editDistance, latinTokensPos, NA, NB, normalizeDigits } from "./text";

export type DayRef =
  | { kind: "offset"; offset: number }
  | { kind: "weekday"; weekday: number; next: boolean }
  | { kind: "date"; day: number; month: number | null };

export interface SlotExtraction {
  day: DayRef | null;
  slot: Slot | null;
  /** "anytime", "kabhi bhi": the customer lets us pick the slot. */
  anySlot: boolean;
  /** "raat 10 baje", "after 9 pm": a time after the last slot (8 PM); no slot is assumed for it. */
  lateHours?: boolean;
}

const WEEKDAY_WORDS: Record<string, number> = {
  sunday: 0, sun: 0, ravivar: 0, raviwar: 0, itvar: 0, itwar: 0, etwar: 0, itwaar: 0,
  monday: 1, mon: 1, somvar: 1, somwar: 1, somvaar: 1,
  tuesday: 2, tue: 2, tues: 2, mangalvar: 2, mangalwar: 2, mangal: 2,
  wednesday: 3, wed: 3, weds: 3, budhvar: 3, budhwar: 3, budh: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, guruvar: 4, guruwar: 4, veervar: 4, brihaspativar: 4,
  friday: 5, fri: 5, shukravar: 5, shukrawar: 5, shukra: 5,
  saturday: 6, sat: 6, shanivar: 6, shaniwar: 6, shani: 6,
};

// Canonical tokens for Romanised text. Typos are handled by fuzzy matching against FUZZY below.
const CANON: Record<string, string> = {
  tomorrow: "TOMORROW", tmrw: "TOMORROW", tmr: "TOMORROW", tmrow: "TOMORROW", tomo: "TOMORROW", "2moro": "TOMORROW",
  "2mrw": "TOMORROW", "2morrow": "TOMORROW", kal: "TOMORROW", kl: "TOMORROW", kall: "TOMORROW",
  today: "TODAY", tday: "TODAY", "2day": "TODAY", aaj: "TODAY", aj: "TODAY", aajj: "TODAY",
  tonight: "TONIGHT", tonite: "TONIGHT",
  parso: "DAYAFTER", parson: "DAYAFTER", parsoon: "DAYAFTER", parsu: "DAYAFTER", parsho: "DAYAFTER", parsoo: "DAYAFTER",
  parsuon: "DAYAFTER", overmorrow: "DAYAFTER",
  morning: "MORNING", mrng: "MORNING", morn: "MORNING", mornin: "MORNING", subah: "MORNING", subha: "MORNING",
  suba: "MORNING", subeh: "MORNING", subhe: "MORNING", savere: "MORNING", savera: "MORNING", sawere: "MORNING",
  afternoon: "AFTERNOON", noon: "AFTERNOON", aftrnoon: "AFTERNOON", afternon: "AFTERNOON", dopahar: "AFTERNOON",
  dopehar: "AFTERNOON", dophar: "AFTERNOON", dopher: "AFTERNOON", dupahar: "AFTERNOON", dopaher: "AFTERNOON",
  dupehar: "AFTERNOON", dopahr: "AFTERNOON", lunch: "AFTERNOON",
  evening: "EVENING", evng: "EVENING", eve: "EVENING", evenin: "EVENING", eveing: "EVENING", shaam: "EVENING",
  sham: "EVENING", saam: "EVENING", night: "EVENING", nite: "EVENING", raat: "EVENING",
  next: "NEXT", agle: "NEXT", agla: "NEXT", agli: "NEXT", coming: "NEXT",
  day: "DAY", after: "AFTER", days: "DAYS", din: "DAYS", baad: "LATER", later: "LATER", in: "IN",
  // Tamil in Roman script.
  naalai: "TOMORROW", naalaiku: "TOMORROW", naalaikku: "TOMORROW", nalaiku: "TOMORROW", nalai: "TOMORROW", naale: "TOMORROW",
  marunaal: "DAYAFTER", marunal: "DAYAFTER", marudhinam: "DAYAFTER", naalanaiku: "DAYAFTER", naalanniku: "DAYAFTER", naalanniki: "DAYAFTER", nalanniku: "DAYAFTER", naalaniku: "DAYAFTER",
  inniki: "TODAY", innaiku: "TODAY", indru: "TODAY", inaiku: "TODAY", innikku: "TODAY",
  kaalai: "MORNING", kaalaila: "MORNING", kalaila: "MORNING", kaalaile: "MORNING", kaalaiyila: "MORNING", kalai: "MORNING",
  madhiyam: "AFTERNOON", mathiyam: "AFTERNOON", madhiyathula: "AFTERNOON", mathiyathula: "AFTERNOON",
  maalai: "EVENING", maalaila: "EVENING", malaila: "EVENING", saayangaalam: "EVENING", sayangalam: "EVENING", saayangalam: "EVENING", sayangaalam: "EVENING", saayankalam: "EVENING",
  iravu: "EVENING", raathiri: "EVENING", rathiri: "EVENING",
  week: "WEEK", hafte: "WEEK", hafta: "WEEK", anytime: "ANY", any: "ANYW", kabhi: "KABHI", bhi: "BHI", time: "TIME",
};
for (const [w, n] of Object.entries(WEEKDAY_WORDS)) CANON[w] = `WD${n}`;

const FUZZY = ["tomorrow", "morning", "afternoon", "evening", "tonight", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "dopahar", "subah", "shaam", "parso"];

function canonToken(tok: string): string {
  if (CANON[tok]) return CANON[tok];
  if (tok.length >= 5 && /^[a-z]+$/.test(tok)) {
    let best: string | null = null;
    let bestD = 99;
    let tie = false;
    for (const w of FUZZY) {
      const max = w.length >= 8 ? 2 : 1;
      const d = editDistance(tok, w);
      if (d <= max) {
        if (d < bestD) {
          best = w;
          bestD = d;
          tie = false;
        } else if (d === bestD) tie = true;
      }
    }
    if (best && !tie) return CANON[best];
  }
  return tok;
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5 };
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
// Also "the third time / 2nd attempt": a count, not a date.
const ADDRESS_AFTER_ORDINAL = /^(cross|main|floor|stage|block|phase|street|st|lane|road|rd|sector|avenue|ave|b|c|e|n|s|w|time|times|attempt|attempts|try|call|baar|delivery)$/;

// A date in English ordinal words, as speech-to-text writes it: "twenty sixth", "the fifth".
const ORDINAL_UNITS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
};
const ORDINAL_SINGLE: Record<string, number> = {
  ...ORDINAL_UNITS, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16,
  seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
};
const ORDINAL_TENS: Record<string, number> = { twenty: 20, thirty: 30 };

/** "twenty sixth" / "twenty-sixth" at token i: [day, tokens used], or null. */
function ordinalWords(tokens: string[], i: number): [number, number] | null {
  const t = tokens[i];
  const hyph = /^(twenty|thirty)-?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)$/.exec(t);
  if (hyph) return [ORDINAL_TENS[hyph[1]] + ORDINAL_UNITS[hyph[2]], 1];
  if (ORDINAL_TENS[t] && ORDINAL_UNITS[tokens[i + 1] ?? ""]) return [ORDINAL_TENS[t] + ORDINAL_UNITS[tokens[i + 1]], 2];
  if (ORDINAL_SINGLE[t]) return [ORDINAL_SINGLE[t], 1];
  return null;
}

interface Hit<T> {
  pos: number;
  value: T;
}

function lastHit<T>(hits: Hit<T>[]): T | null {
  if (hits.length === 0) return null;
  return hits.reduce((a, b) => (b.pos >= a.pos ? b : a)).value;
}

type Tok = { tok: string; pos: number };

function latinDayHits(toks: Tok[], raw: string): Hit<DayRef>[] {
  const tokens = toks.map((t) => t.tok);
  const c = tokens.map(canonToken);
  const hits: Hit<DayRef>[] = [];
  for (let i = 0; i < c.length; i++) {
    const t = c[i];
    const pos = toks[i].pos;
    if (t === "DAY" && c[i + 1] === "AFTER" && (c[i + 2] === "TOMORROW" || !/^\d|^(one|two|three)$/.test(tokens[i + 2] ?? ""))) {
      hits.push({ pos, value: { kind: "offset", offset: 2 } });
      i += c[i + 2] === "TOMORROW" ? 2 : 1;
      continue;
    }
    // "naalai marunaal" (Tamil: day after tomorrow) holds the word for tomorrow.
    if (t === "TOMORROW" && c[i + 1] === "DAYAFTER") {
      hits.push({ pos, value: { kind: "offset", offset: 2 } });
      i += 1;
      continue;
    }
    if (t === "DAYAFTER") hits.push({ pos, value: { kind: "offset", offset: 2 } });
    else if (t === "TOMORROW") hits.push({ pos, value: { kind: "offset", offset: 1 } });
    else if (t === "TODAY" || t === "TONIGHT") hits.push({ pos, value: { kind: "offset", offset: 0 } });
    else if (/^WD\d$/.test(t)) {
      hits.push({ pos, value: { kind: "weekday", weekday: Number(t.slice(2)), next: c[i - 1] === "NEXT" } });
    } else if (t === "WEEK" && c[i - 1] === "NEXT") hits.push({ pos, value: { kind: "offset", offset: 7 } });
    else if (t === "DAYS" || t === "DAY") {
      // "in 2 days", "2 days later", "after 2 days", "2 din baad", "do din baad"
      const prev = tokens[i - 1];
      const n = prev ? (/^\d$/.test(prev) ? Number(prev) : NUMBER_WORDS[prev]) : undefined;
      const later = c[i + 1] === "LATER" || c[i + 1] === "AFTER" || c[i - 2] === "IN" || c[i - 2] === "AFTER";
      if (n !== undefined && later) hits.push({ pos, value: { kind: "offset", offset: n } });
    }
  }
  // Dates: "26th", "26 dec", "dec 26", "26/12", "26 tarikh". Ordinals followed by an address word ("2nd Cross") are not dates.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const pos = toks[i].pos;
    const next = tokens[i + 1] ?? "";
    const monthNext = MONTHS[next] ?? null;
    const words = ordinalWords(tokens, i);
    if (words) {
      const [d, used] = words;
      const after = tokens[i + used] ?? "";
      const month = MONTHS[after] ?? (after === "of" ? (MONTHS[tokens[i + used + 1] ?? ""] ?? null) : null);
      const compound = used === 2 || /-/.test(t);
      // A lone "fifth" is a date only as "the fifth", "on the fifth", "fifth of Jan" or "fifth ko"; "first floor" is not.
      const rawAfter = raw.slice(pos + tokens.slice(i, i + used).join(" ").length);
      const marked = tokens[i - 1] === "the" || month !== null || /^(tarikh|tareekh|tarik|date|ko)$/.test(after) || /^\s*(?:को|ko)(?![\p{L}\p{M}])/u.test(rawAfter);
      const plain = d > 2 && /^(on|from|by|till|until)$/.test(tokens[i - 1] ?? "");
      if (d >= 1 && d <= 31 && !ADDRESS_AFTER_ORDINAL.test(after) && (compound || marked || plain)) hits.push({ pos, value: { kind: "date", day: d, month } });
      i += used - 1;
      continue;
    }
    const ord = /^(\d{1,2})(st|nd|rd|th)$/.exec(t);
    if (ord) {
      if (ADDRESS_AFTER_ORDINAL.test(next)) continue;
      const d = Number(ord[1]);
      if (d >= 1 && d <= 31) hits.push({ pos, value: { kind: "date", day: d, month: monthNext } });
      continue;
    }
    if (/^\d{1,2}$/.test(t)) {
      const d = Number(t);
      if (d < 1 || d > 31) continue;
      if (monthNext) hits.push({ pos, value: { kind: "date", day: d, month: monthNext } });
      else if (/^(tarikh|tareekh|tarik|date)$/.test(next)) hits.push({ pos, value: { kind: "date", day: d, month: null } });
      continue;
    }
    if (MONTHS[t]) {
      const dm = /^(\d{1,2})(st|nd|rd|th)?$/.exec(next);
      if (dm) hits.push({ pos, value: { kind: "date", day: Number(dm[1]), month: MONTHS[t] } });
    }
  }
  // "26/12", "26-12" (not a time range like "4-6 pm").
  const slash = /(?<![\d/])(\d{1,2})[/.-](\d{1,2})(?![\d/.-])(?!\s*(?:am|pm|a\.m|p\.m|baje|bje|बजे|மணி))/i.exec(raw);
  if (slash) {
    const d = Number(slash[1]);
    const mo = Number(slash[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) hits.push({ pos: slash.index, value: { kind: "date", day: d, month: mo } });
  }
  return hits;
}

const HI_WEEKDAYS: [RegExp, number][] = [
  [/रविवार|इतवार/u, 0], [/सोमवार/u, 1], [/मंगलवार/u, 2], [/बुधवार/u, 3], [/गुरुवार|बृहस्पतिवार|वीरवार/u, 4], [/शुक्रवार/u, 5], [/शनिवार/u, 6],
];
const TA_WEEKDAYS: [RegExp, number][] = [
  [/ஞாயிறு|ஞாயிற்று/u, 0], [/திங்க/u, 1], [/செவ்வாய்/u, 2], [/புதன்/u, 3], [/வியாழ/u, 4], [/வெள்ளி/u, 5], [/சனி/u, 6],
];

// Day numbers said as Hindi words ("पच्चीस को", "chhabbis ko"), as speech-to-text writes them.
const HI_NUMBER_WORDS: [string, number][] = [
  ["एक", 1], ["दो", 2], ["तीन", 3], ["चार", 4], ["पाँच", 5], ["पांच", 5], ["छह", 6], ["छः", 6], ["सात", 7], ["आठ", 8], ["नौ", 9], ["दस", 10],
  ["ग्यारह", 11], ["बारह", 12], ["तेरह", 13], ["चौदह", 14], ["पंद्रह", 15], ["पन्द्रह", 15], ["सोलह", 16], ["सत्रह", 17], ["अठारह", 18], ["उन्नीस", 19],
  ["बीस", 20], ["इक्कीस", 21], ["बाईस", 22], ["तेईस", 23], ["चौबीस", 24], ["पच्चीस", 25], ["छब्बीस", 26], ["सत्ताईस", 27], ["अट्ठाईस", 28], ["अठाईस", 28],
  ["उनतीस", 29], ["तीस", 30], ["इकतीस", 31],
  ["gyarah", 11], ["barah", 12], ["terah", 13], ["chaudah", 14], ["pandrah", 15], ["solah", 16], ["satrah", 17], ["atharah", 18], ["unnis", 19],
  ["bees", 20], ["ikkis", 21], ["bais", 22], ["teis", 23], ["chaubis", 24], ["chaubees", 24], ["pachchis", 25], ["pacchis", 25], ["pachis", 25], ["pachees", 25],
  ["chhabbis", 26], ["chabbis", 26], ["chhabees", 26], ["sattais", 27], ["sattaees", 27], ["atthais", 28], ["athais", 28], ["atthaees", 28],
  ["unatis", 29], ["untees", 29], ["unattis", 29], ["tees", 30], ["ikattis", 31], ["iktees", 31], ["ikatis", 31],
];
const HI_MONTH_AFTER: [RegExp, number][] = [
  [/^(?:december|dec|दिसंबर|दिसम्बर)(?![\p{L}\p{M}])/iu, 12],
  [/^(?:january|jan|जनवरी)(?![\p{L}\p{M}])/iu, 1],
];

function hindiNumberDateHits(text: string): Hit<DayRef>[] {
  const hits: Hit<DayRef>[] = [];
  for (const [word, d] of HI_NUMBER_WORDS) {
    const re = new RegExp(`${NB}${word}${NA}`, "giu");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const after = text.slice(m.index + m[0].length).trimStart();
      const month = HI_MONTH_AFTER.find(([r]) => r.test(after))?.[1] ?? null;
      const marker = /^(?:तारीख|tarikh|tareekh|tarik|date)(?![\p{L}\p{M}])/iu.test(after);
      // "को" after a small number is too often something else ("do ko"): only from 11 up.
      const ko = d >= 11 && /^(?:को|ko)(?![\p{L}\p{M}])/iu.test(after);
      if (month !== null || marker || ko) hits.push({ pos: m.index, value: { kind: "date", day: d, month } });
    }
  }
  return hits;
}

function nativeDayHits(text: string): Hit<DayRef>[] {
  const hits: Hit<DayRef>[] = hindiNumberDateHits(text);
  const add = (re: RegExp, value: DayRef) => {
    const g = new RegExp(re.source, "gu");
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) hits.push({ pos: m.index, value });
  };
  // Hindi. "परसों" before "कल" is not needed (different words), but "कल" must stand alone.
  add(new RegExp(`${NB}(?:परसों|परसो|परसौं)${NA}`), { kind: "offset", offset: 2 });
  add(new RegExp(`${NB}कल${NA}`), { kind: "offset", offset: 1 });
  add(new RegExp(`${NB}आज${NA}`), { kind: "offset", offset: 0 });
  const nextHi = /अगले|अगला|आने वाले/u.test(text);
  for (const [re, wd] of HI_WEEKDAYS) add(re, { kind: "weekday", weekday: wd, next: nextHi });
  const hiN = /(\d)\s*दिन\s*(?:बाद|के बाद)/u.exec(text);
  if (hiN) hits.push({ pos: hiN.index, value: { kind: "offset", offset: Number(hiN[1]) } });
  const hiDate = /(\d{1,2})\s*तारीख/u.exec(text);
  if (hiDate) hits.push({ pos: hiDate.index, value: { kind: "date", day: Number(hiDate[1]), month: null } });

  // Tamil. "நாளை மறுநாள்" (day after) contains "நாளை" (tomorrow): match it first and mask it.
  let ta = text;
  const dayAfter = /நாளை\s*மறுநாள்|நாளை\s*மறுதினம்|நாளன்னைக்கு|நாளான்னைக்கு|மறுநாள்/gu;
  let m: RegExpExecArray | null;
  while ((m = dayAfter.exec(text))) {
    hits.push({ pos: m.index, value: { kind: "offset", offset: 2 } });
    ta = ta.slice(0, m.index) + " ".repeat(m[0].length) + ta.slice(m.index + m[0].length);
  }
  const tomorrowTa = /நாளை/gu;
  while ((m = tomorrowTa.exec(ta))) hits.push({ pos: m.index, value: { kind: "offset", offset: 1 } });
  const todayTa = /இன்று|இன்னைக்கு|இன்றைக்கு|இன்னிக்கு/gu;
  while ((m = todayTa.exec(ta))) hits.push({ pos: m.index, value: { kind: "offset", offset: 0 } });
  const nextTa = /அடுத்த/u.test(text);
  for (const [re, wd] of TA_WEEKDAYS) add(re, { kind: "weekday", weekday: wd, next: nextTa });
  const taN = /(\d)\s*நாள்\S*\s*(?:கழித்து|பிறகு)/u.exec(text);
  if (taN) hits.push({ pos: taN.index, value: { kind: "offset", offset: Number(taN[1]) } });
  const taDate = /(\d{1,2})\s*(?:ஆம்\s*)?தேதி/u.exec(text);
  if (taDate) hits.push({ pos: taDate.index, value: { kind: "date", day: Number(taDate[1]), month: null } });
  return hits;
}

const HOUR_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

function hourToSlot(h: number, meridiem: "am" | "pm" | null): Slot | null {
  if (meridiem === "am") return h >= 5 && h < 12 ? "morning" : h === 12 ? "afternoon" : null;
  if (meridiem === "pm") {
    if (h === 12 || (h >= 1 && h < 4)) return "afternoon";
    // 9-11 PM is after the last slot (4-8 PM): no slot (the caller marks it as late hours).
    if (h >= 4 && h <= 8) return "evening";
    return null;
  }
  // "5 baje": Indian usage, hours 7-11 are mornings, 12-3 afternoons, 4-9 evenings.
  if (h >= 7 && h <= 11) return "morning";
  if (h === 12 || (h >= 1 && h <= 3)) return "afternoon";
  if (h >= 4 && h <= 9) return "evening";
  if (h >= 13 && h < 16) return "afternoon";
  if (h >= 16 && h <= 21) return "evening";
  return null;
}

function slotHits(text: string, toks: Tok[]): { hits: Hit<Slot>[]; any: boolean; late: boolean } {
  const hits: Hit<Slot>[] = [];
  const c = toks.map((t) => canonToken(t.tok));
  let any = false;
  c.forEach((t, i) => {
    const pos = toks[i].pos;
    if (t === "MORNING") hits.push({ pos, value: "morning" });
    else if (t === "AFTERNOON") hits.push({ pos, value: "afternoon" });
    else if (t === "EVENING" || t === "TONIGHT") hits.push({ pos, value: "evening" });
    if (t === "ANY" || (t === "ANYW" && c[i + 1] === "TIME") || (t === "KABHI" && c[i + 1] === "BHI")) any = true;
  });
  if (/koi\s+bhi\s+time|any\s*time/i.test(text)) any = true;

  const add = (re: RegExp, value: Slot) => {
    const g = new RegExp(re.source, "gu");
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) hits.push({ pos: m.index, value });
  };
  add(/सुबह|सवेरे|सुबहा/u, "morning");
  add(/दोपहर/u, "afternoon");
  add(/शाम|रात/u, "evening");
  add(/காலை/u, "morning");
  // Stems, so locative endings match too: மதியத்தில், இரவில், சாயங்காலத்தில்.
  add(/மதிய|பிற்பகல/u, "afternoon");
  add(/மாலை|சாயங்கால|இரவ|ராத்திரி/u, "evening");
  if (/कभी भी|எப்போது வேண்டுமானாலும்|எந்த நேரமும்/u.test(text)) any = true;

  // Clock times: "10 am", "4pm", "5 baje", "शाम 5 बजे", "மாலை 5 மணி". A period word next to a bare hour
  // sets its half of the day ("raat 10 baje" is 10 PM, not the morning); 9-11 PM is past the last slot.
  let late = false;
  const meridiemNear = (pos: number, end: number): "am" | "pm" | null => {
    const near = `${text.slice(Math.max(0, pos - 14), pos)} ${text.slice(end, end + 14)}`;
    if (/\b(raat|rat|night|tonight|shaam|sham|evening)\b|रात|शाम|இரவு|ராத்திரி|மாலை|சாயங்கால/iu.test(near)) return "pm";
    if (/\b(subah|morning|savere)\b|सुबह|सवेरे|காலை/iu.test(near)) return "am";
    return null;
  };
  const clock = /(?<![\d:])(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|baje|bje|o'?clock|बजे|மணி)(?![a-z])/giu;
  let m: RegExpExecArray | null;
  while ((m = clock.exec(text))) {
    const h = Number(m[1]);
    const unit = m[3].toLowerCase().replace(/\./g, "");
    const mer = unit === "am" ? "am" : unit === "pm" ? "pm" : meridiemNear(m.index, m.index + m[0].length);
    if ((mer === "pm" && h >= 9 && h <= 11) || (h >= 21 && h <= 23)) {
      late = true;
      continue;
    }
    const s = hourToSlot(h, mer);
    if (s) hits.push({ pos: m.index, value: s });
  }
  // "After 4", "after four pm", and the STT's "after for pm": the slot that hour starts (no unit needed).
  const after = /\bafter\s+(\d{1,2}|one|two|three|four|for|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*(a\.?m\.?|p\.?m\.?))?(?![\p{L}\d:])/giu;
  while ((m = after.exec(text))) {
    const h = /\d/.test(m[1]) ? Number(m[1]) : HOUR_WORDS[m[1].toLowerCase()];
    const unit = (m[2] ?? "").toLowerCase().replace(/\./g, "");
    const mer = unit === "am" ? "am" : unit === "pm" ? "pm" : null;
    if (mer === "pm" && h >= 9 && h <= 11) {
      late = true;
      continue;
    }
    const s = hourToSlot(h, mer);
    if (s) hits.push({ pos: m.index, value: s });
  }
  // A night-time hour: the "raat / night" word next to it is not a choice of the evening slot either.
  if (late) return { hits: hits.filter((x) => x.value !== "evening"), any, late };
  return { hits, any, late };
}

// A slot the customer says they are OUT for: "Afternoon mein jaana hai", "shaam ko nahi", "I'm busy in
// the evening", "not in the morning". It is not the slot they are asking for (Kartik's call 3, 25 Dec:
// "morning, early morning. Afternoon में जाना है" was read back as the afternoon).
const OUT_AFTER = /^(?:(?:में|mein|me|main|ko|को|toh|to|तो|ke\s+time|के\s+समय)\s+)?(?:(?:mujhe|मुझे|main|mai|मैं)\s+)?(?:जाना|jaana|jana|nikalna|निकलना|bahar|बाहर|nahi|nhi|nahin|नहीं|busy|बिज़ी|बिजी|not\s+(?:possible|available|free|home|ok|okay)|i'?m\s+(?:out|busy|not)|won'?t\s+be|doesn'?t\s+work|is\s+not)(?![\p{L}\p{M}])/iu;
// "No" / "nahi" BEFORE a slot is a correction ("subah... nahi nahi, shaam ko" = the evening), not "not that slot";
// Hinglish negates after the word ("shaam ko nahi"), which OUT_AFTER handles.
const OUT_BEFORE = /(?:\bnot|\bexcept|\bbusy|\bout|\bwork)\s+(?:in\s+|on\s+|at\s+)?(?:the\s+)?$/iu;

// "Aaj nahi", "kal nahi aaya", "not tomorrow", "आज नहीं", "நாளை வேண்டாம்": the day is ruled out, not chosen.
const DAY_NEG_AFTER = /^(?:ko\s+|को\s+|toh\s+|to\s+)?(?:nahi|nhi|nahin|nai|not|mat|नहीं|नही|मत|இல்ல|இல்லை|வேண்டாம்|முடியாது)(?![\p{L}\p{M}])/iu;
function dayNegated(text: string, h: Hit<DayRef>): boolean {
  const after = text.slice(h.pos).replace(/^\S+/u, "").replace(/^[\s,.]+/u, "");
  const before = text.slice(Math.max(0, h.pos - 12), h.pos);
  return DAY_NEG_AFTER.test(after) || /\bnot\s+$/i.test(before);
}

function notOutFor(text: string, h: Hit<Slot>): boolean {
  const after = text.slice(h.pos).replace(/^\S+/u, "").trimStart();
  const before = text.slice(Math.max(0, h.pos - 30), h.pos);
  return !OUT_AFTER.test(after) && !OUT_BEFORE.test(before);
}

export function extractSlot(text: string): SlotExtraction {
  const t = normalizeDigits(text);
  const toks = latinTokensPos(t);
  const day = lastHit([...latinDayHits(toks, t), ...nativeDayHits(t)].filter((h) => !dayNegated(t, h)));
  const { hits: all, any, late } = slotHits(t, toks);
  const hits = all.filter((h) => notOutFor(t, h));
  const slot = lastHit(hits);
  return { day, slot, anySlot: any && !slot, ...(late && !slot ? { lateHours: true } : {}) };
}
