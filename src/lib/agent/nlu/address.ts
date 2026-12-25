// Address parsing: line1 (house no. + street), landmark, pincode and an optional city.
// Built for how customers actually type it: one line, comma-separated, a preamble sentence,
// "near X" / "landmark X" / "X ke paas" / "X के पास" / "X அருகில்", and a pincode with or without a marker.

import { normalizeDigits } from "./text";

export interface PincodeHit {
  value: string; // digits as typed (may be the wrong length: the engine rejects those)
  start: number;
  end: number; // span includes the "pincode" marker when there is one
}

export interface ParsedAddress {
  line1: string | null;
  landmark: string | null;
  noLandmark: boolean;
  pincode: string | null;
  city: string | null;
}

const PIN_MARKER = String.raw`(?:pin\s*code|pincode|pin|zip\s*code|zip|postal\s*code|post\s*code|पिन\s*कोड|पिनकोड|पिन|பின்\s*கோடு|பின்கோடு|அஞ்சல்\s*குறியீடு)`;
const HOUSE_WORDS = String.raw`(?:flat|house|h\.?\s*no|plot|door|room|shop|ghar\s*(?:no|number|num)|makaan|no|#|unit|apt|bldg|building|makan|mkn|मकान|फ़्लैट|फ्लैट|प्लॉट|घर|வீடு|கதவு|பிளாட்|எண்)`;

/** Blanks out phone numbers (keeping string length) so they are never read as pincodes. */
function blankPhones(t: string): string {
  return t
    .replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, (m) => " ".repeat(m.length))
    .replace(/(?<!\d)\d{10,}(?!\d)/g, (m) => " ".repeat(m.length));
}

export function extractPincode(text: string, opts: { short?: boolean } = {}): PincodeHit | null {
  const t = blankPhones(normalizeDigits(text));
  // 1. An explicit marker: "pincode 560038", "pin: 411 021", "पिनकोड 110016", "பின்கோடு 600020".
  const marked = new RegExp(`(?<![a-z])${PIN_MARKER}\\s*(?:no\\.?|number|is|hai|है|:|-|#)?\\s*[:\\-]?\\s*(\\d[\\d ]{1,8}\\d)(?!\\d)`, "giu");
  let m: RegExpExecArray | null;
  let best: PincodeHit | null = null;
  while ((m = marked.exec(t))) {
    const digits = m[1].replace(/\s+/g, "");
    if (digits.length >= 3 && digits.length <= 8) best = { value: digits, start: m.index, end: m.index + m[0].length };
  }
  if (best) return best;

  // 2. A bare 6-digit number that isn't a house number ("Flat 302" never qualifies anyway).
  const six = /(?<![\d/-])(\d{6})(?![\d/-])/g;
  while ((m = six.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 12), m.index);
    if (new RegExp(`${HOUSE_WORDS}\\.?\\s*[:#-]?\\s*$`, "iu").test(before)) continue;
    best = { value: m[1], start: m.index, end: m.index + 6 };
  }
  if (best) return best;

  // 3. "411 021" written with a space, when the message is just a pincode answer.
  if (opts.short) {
    const spaced = /(?<!\d)(\d{3}) (\d{3})(?!\d)/.exec(t);
    if (spaced) return { value: spaced[1] + spaced[2], start: spaced.index, end: spaced.index + 7 };
  }

  // 4. A wrong-length attempt (5, 7 or 8 digits) at the very end of an address or as a short answer.
  const trailing = /(?:^|[\s,])(\d{5}|\d{7,8})\s*[.!।]?\s*$/.exec(t);
  if (trailing) {
    const start = trailing.index + trailing[0].indexOf(trailing[1]);
    return { value: trailing[1], start, end: start + trailing[1].length };
  }
  if (opts.short) {
    const five = /(?<![\d/-])(\d{5})(?![\d/-])/.exec(t);
    if (five) return { value: five[1], start: five.index, end: five.index + 5 };
  }
  return null;
}

const NEAR_PREFIX = /^(?:near\s+by|nearby|near|nr\.?|close\s+to|landmark\s*(?:is|:|-)?|land\s+mark\s*(?:is|:|-)?|lm\s*[:\-]?|लैंडमार्क\s*(?:है|:)?|लैंडमार्क|அடையாளம்\s*:?|லேண்ட்மார்க்\s*:?)\s*[:\-]?\s*(.+)$/iu;
const DIRECTION_PREFIX = /^(?:opp\.?|opposite|behind|beside|next\s+to|in\s+front\s+of|adjacent\s+to|across\s+from)\s+.+$/iu;
const NEAR_SUFFIX = /^(.+?)\s+(?:ke\s+paas|ke\s+pass|ke\s+pas|kay\s+paas|ke\s+nazdeek|ke\s+najdeek|के\s+पास|के\s+नज़दीक|के\s+नजदीक|அருகில்|அருகே|பக்கத்தில்|பக்கத்துல|கிட்ட|pakkathula|pakkathil|pakkathile|pakkam|kitta|arugil|aruge)(?:\s+(?:hai|h|है|இருக்கு|இருக்கிறது|உள்ளது))?$/iu;
// Spoken order: "paas mein Apollo pharmacy hai", "पास में मंदिर है", "பக்கத்துல முருகன் கோவில் இருக்கு".
const NEAR_LEAD = /^(?:paas\s+(?:mein|me|main)|pass\s+(?:mein|me)|bagal\s+(?:mein|me)|पास\s*में|बगल\s*में|பக்கத்துல|பக்கத்தில்|அருகில்|pakkathula)\s+(.+?)(?:\s+(?:hai|h|है|இருக்கு|இருக்கிறது|உள்ளது))?$/iu;
const DIRECTION_SUFFIX = /^(.+?)\s+(?:ke\s+saamne|ke\s+samne|ke\s+peeche|ke\s+piche|के\s+सामने|के\s+पीछे|எதிரில்|எதிரே|பின்னால்)$/iu;
const INLINE_NEAR = /\s+(?:near|nr\.?|landmark|landmark\s*:)\s+/iu;

const NO_LANDMARK = /\b(no\s+land\s*mark|no landmark|landmark\s+(nahi|nhi|nahin|not)|koi\s+landmark\s+nahi|nothing\s+(nearby|near)|no\s+nearby|none|nil|skip|not\s+applicable|n\/a)\b|कोई\s*लैंडमार्क\s*नहीं|लैंडमार्क\s*नहीं|அடையாளம்\s*(எதுவும்\s*)?இல்லை|லேண்ட்மார்க்\s*இல்லை/iu;

export function saysNoLandmark(text: string): boolean {
  return NO_LANDMARK.test(text);
}

const CITIES: Record<string, string> = {};
for (const c of [
  "Mumbai", "Navi Mumbai", "Thane", "Delhi", "New Delhi", "Bengaluru", "Bangalore", "Chennai", "Hyderabad", "Secunderabad", "Pune",
  "Kolkata", "Ahmedabad", "Jaipur", "Lucknow", "Patna", "Coimbatore", "Kochi", "Gurugram", "Gurgaon", "Noida", "Greater Noida",
  "Ghaziabad", "Faridabad", "Indore", "Bhopal", "Nagpur", "Surat", "Vadodara", "Chandigarh", "Madurai", "Trichy", "Tiruchirappalli",
  "Salem", "Mysuru", "Mysore", "Visakhapatnam", "Vizag", "Kanpur", "Varanasi", "Agra", "Ludhiana", "Amritsar", "Dehradun",
  "Ranchi", "Bhubaneswar", "Guwahati", "Raipur", "Nashik", "Aurangabad", "Rajkot", "Jodhpur", "Udaipur", "Mangaluru", "Mangalore",
  "Thiruvananthapuram", "Trivandrum", "Vijayawada", "Tirupur", "Tiruppur", "Vellore", "Erode",
]) CITIES[c.toLowerCase()] = c;
const NATIVE_CITIES: Record<string, string> = {
  "मुंबई": "Mumbai", "दिल्ली": "Delhi", "नई दिल्ली": "New Delhi", "बेंगलुरु": "Bengaluru", "बैंगलोर": "Bengaluru", "चेन्नई": "Chennai",
  "हैदराबाद": "Hyderabad", "पुणे": "Pune", "कोलकाता": "Kolkata", "जयपुर": "Jaipur", "लखनऊ": "Lucknow", "पटना": "Patna", "नोएडा": "Noida",
  "गुरुग्राम": "Gurugram", "गुड़गांव": "Gurugram", "इंदौर": "Indore", "भोपाल": "Bhopal",
  "சென்னை": "Chennai", "கோயம்புத்தூர்": "Coimbatore", "கோவை": "Coimbatore", "மதுரை": "Madurai", "திருச்சி": "Trichy", "சேலம்": "Salem",
  "பெங்களூரு": "Bengaluru", "மும்பை": "Mumbai", "டெல்லி": "Delhi", "ஹைதராபாத்": "Hyderabad", "திருப்பூர்": "Tiruppur", "வேலூர்": "Vellore",
};
const STATES = /^(maharashtra|karnataka|tamil\s*nadu|tn|kerala|telangana|andhra\s*pradesh|ap|uttar\s*pradesh|up|delhi\s*ncr|ncr|haryana|punjab|rajasthan|gujarat|west\s*bengal|wb|bihar|madhya\s*pradesh|mp|odisha|india|महाराष्ट्र|कर्नाटक|तमिलनाडु|बिहार|उत्तर\s*प्रदेश|राजस्थान|தமிழ்நாடு|கர்நாடகா|இந்தியா)$/iu;

function cityOf(part: string): string | null {
  const p = part.trim().replace(/[.।]+$/u, "");
  return CITIES[p.toLowerCase()] ?? NATIVE_CITIES[p] ?? null;
}

const STREET_WORDS = /\b(road|rd|street|st|nagar|colony|sector|lane|cross|main|apartments?|apts?|society|layout|extension|ext|park|marg|gali|mohalla|chowk|phase|block|avenue|enclave|vihar|puram|salai|bagh|ganj|tower|towers|residency|heights|complex|villa|villas|palya|halli|stage|area|market|bazaar|bazar|circle|chawl|wadi|peth|path|garden|gardens|nivas|niwas|sadan|bhavan|bhawan|lines|town|city|village|gram|basti|kunj|vihar|dham|kothi|plaza|estate|campus|quarters|qtrs)\b|मार्ग|गली|नगर|कॉलोनी|सेक्टर|रोड|मोहल्ला|चौक|தெரு|நகர்|சாலை|காலனி|வீதி|லேஅவுட்|அவென்யூ/iu;
const HOUSE_NO_WORD = /^(flat|house|h\.?no\.?|hno|plot|door|room|shop|no\.?|#|unit|apt\.?|bldg|building|makan|mkn|मकान|फ़्लैट|फ्लैट|प्लॉट|घर|வீடு|கதவு|பிளாட்|எண்)$/iu;
const NOT_HOUSE_BEFORE = /^(sector|phase|stage|block|lane|cross|main|road|street|floor|gali|ward|gate|km|exit|platform|सेक्टर|गली)$/iu;

/** An office unit: "5th floor, Tower B", "3rd floor, Wing C" (a floor plus the tower/wing/block it is in). */
const OFFICE_UNIT = /\b\d{1,2}(?:st|nd|rd|th)?\s+floor\b[\s\S]*\b(?:tower|wing|block|building|bldg)\s+[a-z0-9]{1,3}\b|\b(?:tower|wing|block|building|bldg)\s+[a-z0-9]{1,3}\b[\s\S]*\b\d{1,2}(?:st|nd|rd|th)?\s+floor\b/i;

/** True when line1 carries a house/flat/plot number (not just "Sector 21" or "2nd Cross"). */
export function hasHouseNumber(line1: string): boolean {
  if (OFFICE_UNIT.test(normalizeDigits(line1))) return true;
  const toks = normalizeDigits(line1).split(/[\s,]+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!/\d/.test(t)) continue;
    if (/^\d+(st|nd|rd|th)$/i.test(t)) continue;
    const prev = (toks[i - 1] ?? "").replace(/[.:#-]+$/, "");
    if (NOT_HOUSE_BEFORE.test(prev)) continue;
    return true;
  }
  return false;
}

/** True when line1 has a street/area part besides the house number. */
export function hasStreet(line1: string): boolean {
  const words = normalizeDigits(line1)
    .split(/[\s,]+/)
    .map((w) => w.replace(/[.:#()]/g, ""))
    .filter((w) => w && !/\d/.test(w) && !HOUSE_NO_WORD.test(w) && /[\p{L}\p{M}]{2,}/u.test(w));
  return words.length >= 2 || (words.length === 1 && STREET_WORDS.test(line1));
}

/** A line1 candidate worth keeping (has a house number or a street/area word), not "yes correct". */
export function isAddressish(line: string | null | undefined): boolean {
  return !!line && (hasHouseNumber(line) || STREET_WORDS.test(line));
}

export function isCompleteLine1(line1: string | null | undefined): boolean {
  return !!line1 && hasHouseNumber(line1) && hasStreet(line1);
}

const ADDRESS_WORD = /\b(address|addr|adress|addres|adres)\b|पता|முகவரி|\b(ghar ka|mera|naya|sahi) pata\b|\bpata (galat|sahi|naya)\b/iu;
const HOUSE_WITH_NUMBER = new RegExp(`(?<![\\p{L}])${HOUSE_WORDS}\\.?\\s*(?:no\\.?|number)?\\s*[:#-]?\\s*[a-z]?-?\\d+`, "iu");
const ALNUM_HOUSE = /(?<![\p{L}\d])[a-z]{1,3}-\d{1,4}[a-z]?(?![\p{L}\d])|(?<![\p{L}\d])\d{1,4}\/\d{1,4}(?![\d])/iu;

export function looksLikeAddress(text: string): boolean {
  const t = normalizeDigits(text);
  const commas = (t.match(/[,،]/g) ?? []).length;
  const near = /\b(near|landmark|opposite|opp)\b|ke\s+paas|के\s+पास|அருகில்|அருகே/iu.test(t);
  const house = HOUSE_WITH_NUMBER.test(t) || ALNUM_HOUSE.test(t);
  const pin = extractPincode(t);
  const pinLike = pin !== null && (pin.value.length === 6 || new RegExp(PIN_MARKER, "iu").test(t) || commas >= 1);
  if (pinLike && (commas >= 1 || house || near || ADDRESS_WORD.test(t))) return true;
  if (house && (commas >= 1 || near)) return true;
  if (ADDRESS_WORD.test(t) && (/\d/.test(t) || commas >= 2)) return true;
  return false;
}

const FILLER_LEAD = /^(?:(?:it\s+is|it's|its|this\s+is|my\s+(?:new\s+|correct\s+|full\s+|complete\s+)?address\s+is|(?:the\s+)?(?:new\s+|correct\s+|right\s+|full\s+|complete\s+)?address(?:\s+is)?|naya\s+address(?:\s+hai)?|sahi\s+address(?:\s+hai)?|mera\s+address(?:\s+hai)?|address\s+hai|नया\s+पता(?:\s+है)?|सही\s+पता(?:\s+है)?|मेरा\s+पता(?:\s+है)?|पता(?:\s+है)?|புதிய\s+முகவரி|சரியான\s+முகவரி|என்\s+முகவரி|முகவரி|please\s+(?:deliver|send)\s+(?:it\s+)?to|deliver\s+(?:it\s+)?to|send\s+(?:it\s+)?to|my\s+(?:office|work(?:place)?)(?:\s+address)?(?:\s+instead)?(?:\s+is)?)\s*[:\-–]?\s*)+/iu;

/** Splits off preamble sentences ("The address is wrong.", "पता गलत है।") that carry no address. */
function stripPreamble(t: string): string {
  const protectedT = t.replace(/\b(no|h\.no|nr|opp|st|rd|apt|bldg|blk|flat)\./giu, "$1\u0000");
  const segments = protectedT.split(/(?<=[.!?।])\s+/u);
  const keep: string[] = [];
  let started = false;
  for (const seg of segments) {
    const hasSignal = /\d/.test(seg) || NEAR_SUFFIX.test(seg.trim()) || /\b(near|landmark)\b/i.test(seg) || (seg.match(/,/g) ?? []).length >= 2;
    if (!started && !hasSignal) continue;
    started = true;
    keep.push(seg);
  }
  let joined = (keep.length ? keep : segments).join(" ").replace(/\u0000/g, ".").replace(FILLER_LEAD, "").trim();
  // "address galat hai Flat 302, ..." with no full stop: cut a filler-only prefix before the house number.
  const house = HOUSE_WITH_NUMBER.exec(joined) ?? ALNUM_HOUSE.exec(joined);
  if (house && house.index > 0) {
    const prefix = joined.slice(0, house.index);
    const words = prefix.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    const leadIn = /[:\-–]\s*$/u.test(prefix);
    if (!/\d/.test(prefix) && words.length > 0 && words.length <= 8 && (leadIn || words.every((w) => PREAMBLE_WORDS.has(w)))) joined = joined.slice(house.index).trim();
  }
  return joined;
}

const PREAMBLE_WORDS = new Set(
  ("address addr adress wrong galat missing incorrect correct new naya sahi wala wali waala full complete hai is tha was number ghar ka ki it its my mera " +
    "phone mobile no contact call me on at " +
    "the please pls sorry hi hello sir madam bhaiya ji yeh ye this here here's heres and update change karo kar do de dijiye " +
    "ok okay then so send deliver bhejo bhej bhejna yahan idhar to " +
    "पता गलत है नया सही मेरा पूरा यह कृपया முகவரி தவறு புதிய என் சரியான முழு")
    .split(/\s+/),
);

// A comma-part that is not address at all: a delivery time said in the same breath ("Kal shaam ko
// aana", "come tomorrow evening if you can") or a complaint about the address ("aur address galat likha hai").
const TIME_WORD = /\b(?:kal|aaj|parso|tomorrow|today|tonight|subah|shaam|sham|dopahar|morning|evening|afternoon)\b|(?<![\p{L}\p{M}])(?:कल|आज|परसों|सुबह|शाम|दोपहर|நாளை|இன்று|காலை|மாலை|சாயங்காலம்)(?![\p{L}\p{M}])/iu;
const PREAMBLE_EXTRA = new Set("aur likha likhi likhaa hua hui gaya gayi diya tha thi galti se aapne aapke wrongly written mentioned there".split(" "));

function notAddressPart(part: string): boolean {
  if (/\d/.test(part) || STREET_WORDS.test(part) || /\b(near|landmark|opp(osite)?)\b|paas|के\s*पास|அருகில்/iu.test(part)) return false;
  if (TIME_WORD.test(part)) return true;
  const words = part.toLowerCase().split(/[^\p{L}\p{M}']+/u).filter(Boolean);
  return words.length > 0 && words.every((w) => PREAMBLE_WORDS.has(w) || PREAMBLE_EXTRA.has(w));
}

// An inline fix inside a full address: "flat 4B, not 3B", "flat 4 hai 3 nahi". The new value stays.
const LEADING_NOT = /^(?:not|instead\s+of|na\s+ki|nahi\s+ki)\s+[\p{L}\p{N}/-]+\s*/iu;
const HAI_NAHI = /^(.*?\S)\s+(?:hai|h|है)\s+[\p{L}\p{N}/-]+\s+(?:nahi|nahin|nhi|नहीं)$/iu;

/** Splits an address into parts at commas and sentence stops, keeping "No. 12" and "Dr. Ambedkar Road" whole. */
function addressParts(t: string): string[] {
  const protectedT = t.replace(/\b(no|h\.no|nr|opp|st|rd|apt|bldg|blk|flat|dr|mr|mrs|ms|sri|shri|smt|sec|ph|ave|plot)\./giu, "$1\u0000");
  return protectedT.split(/[,،]|[.।!?](?=\s|$)/u).map((x) => x.replace(/\u0000/g, "."));
}

function cleanPart(p: string): string {
  return p.replace(/^[\s,.;:\-–]+|[\s,.;:\-–।]+$/gu, "").trim();
}

/**
 * Parses whatever address pieces a message holds. Fields it can't find are null; the engine
 * merges them into the draft and asks only for what is missing.
 */
export function parseAddress(text: string): ParsedAddress {
  // Phone numbers are never part of an address line (and must not reach the TMS as one).
  let t = blankPhones(normalizeDigits(text)).replace(/\s+/g, " ").trim();
  const noLandmark = saysNoLandmark(t);
  const pin = extractPincode(t);
  if (pin) {
    // A sentence after the pincode with no address in it ("... 411045. And I'll pay by UPI") is not line1.
    const after = t.slice(pin.end);
    const tail = /^\s*[.!?।]\s+(.+)$/u.exec(after)?.[1] ?? null;
    // So is a clause joined by "aur/and/also/please" with no address in it ("... 110027 aur kal shaam ko hi bhejna").
    const joined = /^\s*[,;]?\s*((?:aur|and|also|plus|but|lekin|magar|par|please|pls|plz|और|மற்றும்)\s.+)$/iu.exec(after)?.[1] ?? null;
    const rest = tail ?? joined;
    const dropTail = rest !== null && !/\d/.test(rest) && !STREET_WORDS.test(rest) && !/\b(near|landmark|opp(osite)?)\b|ke\s+paas|के\s+पास/iu.test(rest);
    t = (t.slice(0, pin.start) + " " + (dropTail ? "" : after)).trim();
  }
  if (noLandmark) t = t.replace(NO_LANDMARK, " ");
  t = stripPreamble(t);

  const line1Parts: string[] = [];
  const landmarks: string[] = [];
  let city: string | null = null;

  for (const raw of addressParts(t)) {
    let part = cleanPart(raw);
    if (!part) continue;
    part = cleanPart(part.replace(LEADING_NOT, ""));
    if (!part) continue;
    const fix = HAI_NAHI.exec(part);
    if (fix) part = cleanPart(fix[1]);
    if (notAddressPart(part)) continue;
    // "Shanti Apartments near SBI ATM" in one comma-part.
    const inline = INLINE_NEAR.exec(part);
    if (inline && inline.index > 0) {
      const before = cleanPart(part.slice(0, inline.index));
      const after = cleanPart(part.slice(inline.index + inline[0].length));
      if (before) line1Parts.push(before);
      if (after) landmarks.push(after);
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = NEAR_LEAD.exec(part))) {
      landmarks.push(cleanPart(m[1]));
      continue;
    }
    if ((m = NEAR_PREFIX.exec(part))) {
      landmarks.push(cleanPart(m[1]));
      continue;
    }
    if (DIRECTION_PREFIX.test(part) || DIRECTION_SUFFIX.test(part)) {
      landmarks.push(part);
      continue;
    }
    if ((m = NEAR_SUFFIX.exec(part))) {
      landmarks.push(cleanPart(m[1]));
      continue;
    }
    const c = cityOf(part);
    if (c) {
      city = c;
      continue;
    }
    if (STATES.test(part)) continue;
    // A city glued to the end of the last part: "Kamaraj Nagar Chennai".
    const lastWord = /^(.*\S)\s+(\S+)$/u.exec(part);
    if (lastWord && cityOf(lastWord[2]) && line1Parts.length > 0) {
      city = cityOf(lastWord[2]);
      part = lastWord[1];
    }
    if (/^(pin|pincode|pin code|पिनकोड|பின்கோடு)$/iu.test(part)) continue;
    line1Parts.push(part);
  }

  // "my address is: ...", "mera address: ...", "en address: ...": the lead-in is not part of the address.
  if (line1Parts.length) {
    line1Parts[0] = line1Parts[0].replace(/^(?:(?:my|mera|meri|mere|en|enga|ennoda|naya|nayi|new|the|correct|sahi|full)\s+)*(?:address|addr|adress|pata)\s*(?:is|hai|h)?\s*[:\-]?\s+(?=\S)/iu, "");
    if (!line1Parts[0]) line1Parts.shift();
  }
  const line1 = line1Parts.length ? line1Parts.join(", ") : null;
  const landmark = landmarks.length ? landmarks.join(", ") : null;
  return { line1, landmark: noLandmark ? null : landmark, noLandmark, pincode: pin?.value ?? null, city };
}

export interface AddressCorrection {
  /** The words that replace ("Flat 17"). */
  to: string;
  /** The words being replaced ("7"). */
  from: string;
}

// "no wait, it's Flat 17 not 7", "17 not 7", "Sion West, not Sion East", "B-24 hai, B-42 nahi".
const CORRECTION_EN = /^(?:(?:no|nope|sorry|oops|wait|actually|correction)[\s,.!:-]*)*(?:it'?s|its|it\s+is|make\s+it)?\s*(.+?)[\s,]+(?:not|instead\s+of|na\s+ki|nahi\s+ki)\s+(.+?)[\s.!]*$/iu;
const CORRECTION_HI = /^(?:(?:nahi|nahin|sorry|ruko|wait|actually)[\s,.!:-]*)*(.+?)\s+(?:hai|h)[\s,]+(.+?)\s+(?:nahi|nahin|nhi)[\s.!]*$/iu;

/** A message that corrects one piece of an address already given, or null. */
export function parseCorrection(text: string): AddressCorrection | null {
  const t = normalizeDigits(text).replace(/\s+/g, " ").trim();
  if (t.length > 80 || /,.*,/.test(t)) return null;
  const m = CORRECTION_EN.exec(t) ?? CORRECTION_HI.exec(t);
  if (!m) return null;
  const to = cleanPart(m[1]);
  const from = cleanPart(m[2]);
  if (!to || !from || to.split(" ").length > 5 || from.split(" ").length > 5 || to.toLowerCase() === from.toLowerCase()) return null;
  return { to, from };
}

function escapeRe(x: string): string {
  return x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Applies a correction to an address line: "Flat 7, Sunrise" with {to: "Flat 17", from: "7"} becomes
 * "Flat 17, Sunrise". Null when the line does not hold the words being replaced.
 */
export function applyCorrection(line: string, c: AddressCorrection): string | null {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(c.from)}(?![\\p{L}\\p{N}])`, "iu");
  const hit = re.exec(line);
  if (!hit) return null;
  // "Flat 17" replacing "7" in "Flat 7": the word before the old value is in the new one, so replace both.
  const before = /(\S+)\s+$/u.exec(line.slice(0, hit.index));
  const toFirst = c.to.split(" ")[0];
  if (before && c.to.split(" ").length > 1 && before[1].toLowerCase() === toFirst.toLowerCase()) {
    const start = hit.index - before[0].length;
    return line.slice(0, start) + c.to + line.slice(hit.index + hit[0].length);
  }
  return line.slice(0, hit.index) + c.to + line.slice(hit.index + hit[0].length);
}
