// Small text helpers shared by the rule-based NLU.

const DEVANAGARI_DIGITS = /[\u0966-\u096F]/g;
const TAMIL_DIGITS = /[\u0BE6-\u0BEF]/g;

/** Devanagari and Tamil digits -> ASCII, so "४११०२१" and "௪௧௧" parse like "411021". */
export function normalizeDigits(s: string): string {
  return s
    .replace(DEVANAGARI_DIGITS, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(TAMIL_DIGITS, (c) => String(c.charCodeAt(0) - 0x0be6));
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
