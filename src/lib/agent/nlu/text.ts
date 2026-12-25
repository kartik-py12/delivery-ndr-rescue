// Small text helpers shared by the rule-based NLU.

const DEVANAGARI_DIGITS = /[\u0966-\u096F]/g;
const TAMIL_DIGITS = /[\u0BE6-\u0BEF]/g;

// Digits said as words, the way speech-to-text writes a pincode or phone number on a call:
// "four zero zero zero six nine", "four double zero...", "चार शून्य शून्य शून्य छह आठ".
const DIGIT_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  shunya: 0, sunya: 0, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6, chha: 6, saat: 7, aath: 8, nau: 9,
  "शून्य": 0, "ज़ीरो": 0, "जीरो": 0, "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "छै": 6, "सात": 7, "आठ": 8, "नौ": 9,
  "பூஜ்யம்": 0, "ஜீரோ": 0, "ஒன்று": 1, "ஒண்ணு": 1, "இரண்டு": 2, "ரெண்டு": 2, "மூன்று": 3, "மூணு": 3, "நான்கு": 4, "நாலு": 4, "ஐந்து": 5, "அஞ்சு": 5, "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9,
};
const REPEAT: Record<string, number> = { double: 2, triple: 3, "डबल": 2, "ट्रिपल": 3, "டபுள்": 2 };
const DW = Object.keys(DIGIT_WORDS).sort((a, b) => b.length - a.length).join("|");
const RP = Object.keys(REPEAT).join("|");
const ONE_DIGIT = `(?:(?:${RP})\\s+)?(?:${DW})`;
const DIGIT_RUN = new RegExp(`(?<![\\p{L}\\p{M}])${ONE_DIGIT}(?:[\\s,.-]+${ONE_DIGIT})+(?![\\p{L}\\p{M}])`, "giu");

/** A run of six or more spoken digits becomes the digits; fewer stay words ("two three things", "one day"). */
function spokenDigits(s: string): string {
  return s.replace(DIGIT_RUN, (run) => {
    let out = "";
    let times = 1;
    for (const w of run.toLowerCase().split(/[\s,.-]+/).filter(Boolean)) {
      if (w in REPEAT) times = REPEAT[w];
      else if (w in DIGIT_WORDS) {
        out += String(DIGIT_WORDS[w]).repeat(times);
        times = 1;
      }
    }
    return out.length >= 6 ? out : run;
  });
}

/** Devanagari and Tamil digits -> ASCII, so "४११०२१" and "௪௧௧" parse like "411021"; spoken digit runs too. */
export function normalizeDigits(s: string): string {
  return spokenDigits(
    s.replace(DEVANAGARI_DIGITS, (c) => String(c.charCodeAt(0) - 0x0966)).replace(TAMIL_DIGITS, (c) => String(c.charCodeAt(0) - 0x0be6)),
  );
}

export function countTamil(s: string): number {
  return (s.match(/[\u0B80-\u0BFF]/g) ?? []).length;
}

export function countDevanagari(s: string): number {
  return (s.match(/[\u0900-\u097F]/g) ?? []).length;
}

/** Lowercase Latin words (digits kept, so "26th" and "4pm" survive). */
export function latinTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9%'\s]/g, " ")
    .replace(/'/g, "")
    .split(/\s+/)
    .filter(Boolean);
}

/** Latin words with their character offsets in the (lowercased) input, for "last mention wins". */
export function latinTokensPos(s: string): { tok: string; pos: number }[] {
  const out: { tok: string; pos: number }[] = [];
  const re = /[a-z0-9%]+(?:['’][a-z]+)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push({ tok: m[0].toLowerCase().replace(/['’]/g, ""), pos: m.index });
  return out;
}

/** Optimal-string-alignment distance: Levenshtein plus adjacent transpositions ("thrusday"). */
export function editDistance(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > 3) return 99;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[n][m];
}

/** A word boundary that also works for Devanagari and Tamil (JS \b is ASCII-only). */
export const NB = "(?<![\\p{L}\\p{M}\\p{N}])";
export const NA = "(?![\\p{L}\\p{M}\\p{N}])";

/** Builds a unicode regex whose alternatives must stand as whole words. */
export function wordRe(alternatives: string[], flags = "iu"): RegExp {
  return new RegExp(`${NB}(?:${alternatives.join("|")})${NA}`, flags);
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
