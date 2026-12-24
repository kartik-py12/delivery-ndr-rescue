// Text normalisation shared by the build script (scripts/build-pincodes.ts) and the runtime index,
// so a name is keyed the same way on both sides.
import { transliterate } from "./translit";

/** Words that India Post appends to office names; they carry no place information. */
const OFFICE_TYPE_TOKENS = new Set(["bo", "so", "ho", "gpo", "po", "mdg", "ndc", "tso", "b.o", "s.o", "h.o", "g.p.o", "p.o"]);

/** Abbreviations that appear in office names, expanded so they match what customers type. */
const ABBREVIATIONS: Record<string, string> = {
  ngr: "Nagar",
  rd: "Road",
  mkt: "Market",
  extn: "Extension",
  bk: "Block",
  blk: "Block",
  sec: "Sector",
  indl: "Industrial",
  inds: "Industrial",
  col: "Colony",
  cly: "Colony",
  chwk: "Chowk",
  stn: "Station",
  vill: "Village",
};

const ROMAN = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/i;

/** "KAPURTHALA TOWN" -> "Kapurthala Town"; keeps roman numerals and already mixed-case words. */
export function titleCase(s: string): string {
  return s
    .split(/(\s+|-|\/)/)
    .map((w) => {
      if (!/[a-z]/i.test(w)) return w;
      if (ROMAN.test(w)) return w.toUpperCase();
      if (/^(?:[a-z]\.)+[a-z]?\.?$/i.test(w)) return w.toUpperCase(); // initials: "S.A.S"
      if (/[a-z]/.test(w) && /[A-Z]/.test(w)) return w; // already mixed case, trust it
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join("");
}

/**
 * Turns an India Post office name into a locality name a customer would say:
 * "Koramangala VI Bk S.O" -> "Koramangala VI Block", "New Colony SO Gurgaon" -> "New Colony",
 * "Gandhinagar S.O (Dakshina Kannada)" -> "Gandhinagar", "KAPURTHALA TOWN SO" -> "Kapurthala Town".
 * Returns "" when nothing place-like is left.
 */
export function cleanOfficeName(raw: string, qualifiers: string[] = []): string {
  let s = raw.normalize("NFKC").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  // "S. O" / "B . O" spacing variants
  s = s.replace(/\b([BSH])\s*\.\s*O\b\.?/gi, "$1O").replace(/\b([BSH]) O$/, "$1O");
  // Type suffix glued to the name: "BaragBO" -> "Barag"
  s = s.replace(/([a-z])(?:BO|SO|HO)\b/g, "$1");
  const words = s.split(" ").filter(Boolean);
  // An office-type token in the middle separates the locality from a qualifier ("Nagina SO Gurgaon").
  const typeAt = words.findIndex((w, i) => i > 0 && OFFICE_TYPE_TOKENS.has(w.toLowerCase().replace(/\.$/, "")));
  let kept = typeAt > 0 ? words.slice(0, typeAt) : words;
  kept = kept.filter((w) => !OFFICE_TYPE_TOKENS.has(w.toLowerCase().replace(/\.$/, "")));
  // A trailing state/district qualifier after other words ("Gandhinagar Gujarat") is dropped too.
  const quals = qualifiers.map((q) => q.toLowerCase());
  while (kept.length > 1 && quals.includes(kept[kept.length - 1].toLowerCase())) kept = kept.slice(0, -1);
  kept = kept.map((w) => {
    const bare = w.toLowerCase().replace(/[.,]+$/, "");
    return ABBREVIATIONS[bare] ?? w;
  });
  const out = titleCase(kept.join(" ").replace(/[.,;:]+$/g, "").replace(/\s+/g, " ").trim());
  return /[a-z]/i.test(out) ? out : "";
}

/**
 * Lowercase ASCII words separated by single spaces. Devanagari and Tamil are transliterated,
 * Latin diacritics are stripped, punctuation becomes a space.
 */
export function asciiKey(s: string): string {
  const latin = transliterate(s);
  return latin
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** asciiKey without spaces: "Gandhi Nagar" and "Gandhinagar" both become "gandhinagar". */
export function compactKey(s: string): string {
  return asciiKey(s).replace(/ /g, "");
}

/**
 * Phonetic folding tuned for romanised Indian place names. Spelling variants that customers
 * produce for the same sound collapse to one key: aa/a, oo/u, ee/i, th/t, dh/d, bh/b, ph/f,
 * w/v, z/j, doubled letters, a trailing "a", n before b/p.
 * Input: a compact key (or one word of an asciiKey). Output uses "C" for the ch-sound.
 */
export function phoneticKey(compact: string): string {
  const s = compact;
  const n = s.length;
  if (!n) return s;
  // Pass 1: consonant digraphs and letter equivalences. Hot path at index build (~500k keys),
  // so this is a hand-rolled scan rather than a chain of regex replaces.
  const a: string[] = [];
  const isVowel = (c: string | undefined) => c === "a" || c === "e" || c === "i" || c === "o" || c === "u";
  for (let i = 0; i < n; i++) {
    const c = s[i];
    const c1 = s[i + 1];
    if (c === "c" && c1 === "h") {
      a.push("C");
      i += s[i + 2] === "h" && s[i + 3] === "h" ? 3 : s[i + 2] === "h" ? 2 : 1; // ch / chh
      continue;
    }
    if (c1 === "h" && DIGRAPH_H[c] !== undefined) {
      a.push(DIGRAPH_H[c]);
      i++;
      continue;
    }
    if (c === "c") {
      if (c1 === "k") continue; // "ck" -> k (the k follows)
      a.push(c1 === "e" || c1 === "i" || c1 === "y" ? "s" : "k");
      continue;
    }
    if (c === "h") {
      const prev = a[a.length - 1];
      // h after a consonant is aspiration noise ("singh", "rh"); keep it after vowels and at the start
      if (prev !== undefined && !isVowel(prev) && prev !== "h") continue;
      a.push("h");
      continue;
    }
    const m = LETTER_MAP[c];
    if (m !== undefined) a.push(m);
    else a.push(c);
  }
  // Pass 2: vowel length (ee/ii/ie -> i, oo/uu -> u, aa -> a), n before b/p -> m, doubled letters.
  let out = "";
  for (let i = 0; i < a.length; i++) {
    let c = a[i];
    const c1 = a[i + 1];
    if ((c === "e" && c1 === "e") || (c === "i" && (c1 === "i" || c1 === "e"))) {
      c = "i";
      i++;
    } else if ((c === "o" && c1 === "o") || (c === "u" && c1 === "u")) {
      c = "u";
      i++;
    } else if (c === "a" && c1 === "a") i++;
    if (c === "n" && (a[i + 1] === "b" || a[i + 1] === "p")) c = "m";
    if (c !== out[out.length - 1]) out += c;
  }
  if (out.length > 3 && out.endsWith("a")) out = out.slice(0, -1);
  if (out.length > 3 && out.endsWith("h")) out = out.slice(0, -1);
  return out;
}

const DIGRAPH_H: Record<string, string> = { s: "s", p: "f", b: "b", d: "d", t: "t", k: "k", g: "g", j: "j", z: "j" };
const LETTER_MAP: Record<string, string> = { q: "k", x: "ks", w: "v", z: "j" };

/** Words of an asciiKey, for token matching. */
export function words(s: string): string[] {
  return asciiKey(s).split(" ").filter(Boolean);
}
