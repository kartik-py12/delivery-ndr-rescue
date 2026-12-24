// PII masking for anything that leaves our boundary (LLM prompts) or lands in logs.
// Replaces phones, emails, UPI ids, pincodes, house numbers, typed address fragments and known
// names/address lines with numbered placeholders (<PHONE_1>, <PIN_1>, <ADDR_1>, <NAME_1>, ...).
// Dates, rupee amounts and slot words are left alone: the LLM needs them to understand the message.

export type PiiMap = Record<string, string>;

export interface KnownPii {
  names?: string[];
  phone?: string;
  addressLines?: string[];
  pincode?: string;
}

export interface MaskOptions {
  /**
   * Leave a short public landmark readable ("near SBI ATM", "Hanuman mandir ke paas") so a model
   * can tell landmark from street. A landmark is a public place, not personal data on its own; the
   * house number, street, area and pincode around it are still masked. Kept only when it has no
   * digits, no possessive ("Rahul's house") and at most 4 words; otherwise masked like the rest.
   * Off by default (logs mask everything); the LLM prompt path turns it on.
   */
  keepLandmarks?: boolean;
}

const NEAR_SUFFIX = /\s*(?:ke\s+paas|ke\s+pass|के\s+पास|அருகில்|அருகே)\s*$/iu;

function publicLandmark(s: string): boolean {
  const t = s.trim();
  if (!t || /\d/.test(t) || /['’]s\b|\bka\s+ghar\b|\bki\s+dukaan\b|का\s+घर/iu.test(t)) return false;
  if (t.split(/\s+/).length > 4) return false;
  return !STREET.test(t);
}

class Masker {
  map: PiiMap = {};
  private counters: Record<string, number> = {};
  private byValue = new Map<string, string>();

  placeholder(kind: string, value: string): string {
    const key = `${kind}:${value.toLowerCase()}`;
    const existing = this.byValue.get(key);
    if (existing) return existing;
    const n = (this.counters[kind] = (this.counters[kind] ?? 0) + 1);
    const ph = `<${kind}_${n}>`;
    this.map[ph] = value;
    this.byValue.set(key, ph);
    return ph;
  }

  replace(text: string, re: RegExp, kind: string, pick: (m: RegExpExecArray) => string | null = (m) => m[0]): string {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    let out = "";
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) {
      const value = pick(m);
      if (value === null) continue;
      const start = m.index + m[0].indexOf(value);
      out += text.slice(last, start) + this.placeholder(kind, value);
      last = start + value.length;
      if (m[0].length === 0) g.lastIndex++;
    }
    return out + text.slice(last);
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
// UPI handles have no dot in the bank part: name@okaxis, 98xxxxxx@ybl.
const UPI = /(?<![\w.])[\w.-]{2,}@[a-z]{2,}(?![\w.@])/i;
const PHONE = /(?:\+?91[\s-]?)?(?<![\d])(?:[6-9]\d{4}[\s-]?\d{5}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4})(?!\d)|(?<!\d)0\d{2,4}[\s-]?\d{6,8}(?!\d)/;
// Pincodes: 6 digits (or a wrong 5-digit attempt) not glued to other digits, and not a rupee amount.
const PIN = /(?<![\d₹/.,-])(?<!₹\s?)(?<!rs\.?\s?)(?<!inr\s?)(\d{6}|\d{5})(?![\d/,.]?\d)/i;
const HOUSE = /(?<![\p{L}])(?:flat|house|h\.?\s?no\.?|plot|door|room|shop|block|bldg|building|apt|unit|no\.?|#|मकान|फ़्लैट|फ्लैट|प्लॉट|வீடு|கதவு|பிளாட்)\s*(?:no\.?|number|नंबर|எண்)?\s*[:#-]?\s*[a-z]?-?\d+[a-z]?(?:\/\d+)?/iu;
const ALNUM_HOUSE = /(?<![\p{L}\d])[a-z]{1,2}-\d{1,4}[a-z]?(?![\p{L}\d])|(?<![\d/])\d{1,4}\/\d{1,4}(?![\d/])/iu;
const STREET = /(road|rd|street|nagar|colony|sector|lane|cross|main|apartments?|apts?|society|layout|extension|park|marg|gali|mohalla|chowk|phase|avenue|enclave|vihar|puram|salai|tower|residency|heights|complex|villa|stage|market|circle|lines|garden|मार्ग|गली|नगर|कॉलोनी|सेक्टर|रोड|தெரு|நகர்|சாலை|காலனி|வீதி)/iu;
const NEAR = /(?:\bnear\b|\bnr\.?\s|\blandmark\b|\bopp(?:osite)?\.?\s|\bbehind\b|ke\s+paas|के\s+पास|அருகில்|அருகே)/iu;
const ADDRESSY = /\b(address|addr|pincode|pin code|landmark)\b|पता|पिनकोड|முகவரி|பின்கோடு/iu;

function looksLikeAddress(text: string): boolean {
  const commas = (text.match(/,/g) ?? []).length;
  if ((HOUSE.test(text) || ALNUM_HOUSE.test(text) || ADDRESSY.test(text) || NEAR.test(text)) && (commas >= 1 || PIN.test(text))) return true;
  // "Shanti Apartments, Sector 21, Pune 411021": street words split by commas, with a pincode.
  return STREET.test(text) && commas >= 1 && PIN.test(text);
}

export function maskPii(text: string, known: KnownPii = {}, opts: MaskOptions = {}): { masked: string; map: PiiMap } {
  const mk = new Masker();
  let t = text;

  // Known values first, so they get their own kind even when a generic rule would also match.
  for (const line of known.addressLines ?? []) {
    if (line && line.trim().length >= 3) t = mk.replace(t, new RegExp(escapeRe(line.trim()), "iu"), "ADDR");
  }
  if (known.phone) {
    const digits = known.phone.replace(/\D/g, "").slice(-10);
    if (digits.length === 10) {
      const spaced = digits.split("").join("[\\s-]?");
      t = mk.replace(t, new RegExp(`(?:\\+?91[\\s-]?)?${spaced}`), "PHONE");
    }
  }
  for (const name of known.names ?? []) {
    for (const part of [name, ...name.split(/\s+/)]) {
      if (part && part.length >= 2) t = mk.replace(t, new RegExp(`(?<![\\p{L}])${escapeRe(part)}(?![\\p{L}])`, "iu"), "NAME");
    }
  }
  if (known.pincode) t = mk.replace(t, new RegExp(`(?<!\\d)${escapeRe(known.pincode)}(?!\\d)`), "PIN");

  t = mk.replace(t, EMAIL, "EMAIL");
  t = mk.replace(t, UPI, "UPI");
  t = mk.replace(t, PHONE, "PHONE");
  t = mk.replace(t, PIN, "PIN", (m) => m[1]);

  if (looksLikeAddress(text)) {
    t = mk.replace(t, HOUSE, "ADDR");
    t = mk.replace(t, ALNUM_HOUSE, "ADDR");
    // Mask each comma-part that reads as a street, area or landmark the customer typed.
    t = t
      .split(/(,)/)
      .map((part) => {
        if (part === "," || !part.trim()) return part;
        if (/^\s*<[A-Z]+_\d+>\s*$/.test(part)) return part;
        if (STREET.test(part) || NEAR.test(part)) {
          const lead = part.match(/^\s*/)?.[0] ?? "";
          const trail = part.match(/\s*$/)?.[0] ?? "";
          const core = part.trim();
          // Keep a preamble sentence ("The address is wrong.") readable; mask what follows it.
          const split = /^(.*?[.।!?]\s+)(.+)$/u.exec(core);
          if (split && !STREET.test(split[1]) && !NEAR.test(split[1])) return lead + split[1] + mk.placeholder("ADDR", split[2]) + trail;
          const nearM = NEAR.exec(core);
          if (nearM && nearM.index === 0) {
            const rest = core.slice(nearM[0].length);
            if (opts.keepLandmarks && publicLandmark(rest)) return part;
            return lead + core.slice(0, nearM[0].length) + (rest.match(/^\s*/)?.[0] ?? "") + mk.placeholder("ADDR", rest.trim()) + trail;
          }
          const suffix = NEAR_SUFFIX.exec(core);
          if (opts.keepLandmarks && suffix && !STREET.test(core.slice(0, suffix.index)) && publicLandmark(core.slice(0, suffix.index))) return part;
          return lead + mk.placeholder("ADDR", core) + trail;
        }
        return part;
      })
      .join("");
  }
  return { masked: t, map: mk.map };
}

export function unmask(text: string, map: PiiMap): string {
  return text.replace(/<[A-Z]+_\d+>/g, (ph) => map[ph] ?? ph);
}

const SENSITIVE_KEY = /phone|mobile|msisdn|name|address|line1|landmark|email|upi/i;

function redactValue(key: string, v: string): string {
  if (/phone|mobile|msisdn/i.test(key)) {
    const d = v.replace(/\D/g, "");
    return d.length >= 4 ? `***${d.slice(-2)}` : "***";
  }
  return v ? "<REDACTED>" : v;
}

/** Deep-copies a structured log payload with PII removed: sensitive keys redacted, free text masked. */
export function maskForLog<T>(obj: T, seen = new WeakSet<object>()): T {
  const walk = (value: unknown, key: string): unknown => {
    if (typeof value === "string") return SENSITIVE_KEY.test(key) ? redactValue(key, value) : maskPii(value).masked;
    if (typeof value === "number" && /phone|mobile|msisdn/i.test(key)) return redactValue(key, String(value));
    if (Array.isArray(value)) return value.map((v) => walk(v, key));
    if (value && typeof value === "object") {
      if (seen.has(value as object)) return "[circular]";
      seen.add(value as object);
      if (value instanceof Date) return value.toISOString();
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = SENSITIVE_KEY.test(k) && v && typeof v === "object" ? "<REDACTED>" : walk(v, k);
      }
      return out;
    }
    return value;
  };
  return walk(obj, "") as T;
}
