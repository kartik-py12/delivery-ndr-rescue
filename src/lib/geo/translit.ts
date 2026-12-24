// Compact rule-based transliteration of Devanagari and Tamil to Latin, good enough to match place
// names against the (Latin) India Post directory: "कपूरथला" -> "kapurthala",
// "கோடம்பாக்கம்" -> "kodambakkam". Not a general-purpose transliterator: vowel length is dropped
// and the phonetic key absorbs what remains (see normalize.ts).

const DEV_START = 0x0900;
const DEV_END = 0x097f;
const TAM_START = 0x0b80;
const TAM_END = 0x0bff;

// ---------------------------------------------------------------- Devanagari

const DEV_CONS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n", "ऩ": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ऱ": "r", "ल": "l", "ळ": "l", "ऴ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
};
// Consonant + nukta (U+093C); NFC keeps these decomposed.
const DEV_NUKTA: Record<string, string> = { "क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f", "य": "y" };
const DEV_PRECOMPOSED_NUKTA: Record<string, string> = {
  "\u0958": "q", "\u0959": "kh", "\u095a": "g", "\u095b": "z", "\u095c": "r", "\u095d": "rh", "\u095e": "f", "\u095f": "y",
};
const DEV_VOWEL: Record<string, string> = {
  "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ऋ": "ri", "ॠ": "ri", "ऌ": "li",
  "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e", "ऎ": "e", "ऒ": "o",
};
const DEV_MATRA: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "ॄ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e", "ॆ": "e", "ॊ": "o",
};
const VIRAMA = "\u094d";
const NUKTA = "\u093c";
const ANUSVARA = "\u0902";
const CHANDRABINDU = "\u0901";
const VISARGA = "\u0903";

type DevUnit =
  | { kind: "c"; cons: string; vowel: string; inherent: boolean; coda: string }
  | { kind: "v"; vowel: string; coda: string };

function devWord(word: string): string {
  const chars = [...word];
  const units: DevUnit[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    let cons: string | undefined = DEV_PRECOMPOSED_NUKTA[ch] ?? DEV_CONS[ch];
    if (cons !== undefined) {
      if (chars[i + 1] === NUKTA) {
        cons = DEV_NUKTA[ch] ?? cons;
        i++;
      }
      const next = chars[i + 1];
      if (next === VIRAMA) {
        units.push({ kind: "c", cons, vowel: "", inherent: false, coda: "" });
        i++;
      } else if (next !== undefined && DEV_MATRA[next] !== undefined) {
        units.push({ kind: "c", cons, vowel: DEV_MATRA[next], inherent: false, coda: "" });
        i++;
      } else {
        units.push({ kind: "c", cons, vowel: "a", inherent: true, coda: "" });
      }
      continue;
    }
    if (DEV_VOWEL[ch] !== undefined) {
      units.push({ kind: "v", vowel: DEV_VOWEL[ch], coda: "" });
      continue;
    }
    if (ch === ANUSVARA || ch === CHANDRABINDU || ch === VISARGA) {
      const last = units[units.length - 1];
      if (last) last.coda = ch === VISARGA ? "h" : "N";
      continue;
    }
    // anything else inside the word (stray marks) is ignored
  }
  if (units.length === 0) return "";

  // Schwa deletion: drop the word-final inherent "a", then medial ones in a V C(a) C V context,
  // left to right ("कपूरथला" = ka-pū-ra-tha-lā -> kapurthala).
  const last = units[units.length - 1];
  if (units.length > 1 && last.kind === "c" && last.inherent && !last.coda) last.vowel = "";
  const hasVowel = (u: DevUnit | undefined) => !!u && u.vowel !== "";
  for (let i = 1; i < units.length - 1; i++) {
    const u = units[i];
    if (u.kind !== "c" || !u.inherent || u.coda || u.vowel === "") continue;
    const prev = units[i - 1];
    const next = units[i + 1];
    if (hasVowel(prev) && !prev.coda && next.kind === "c" && hasVowel(next)) u.vowel = "";
  }

  let out = "";
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    out += u.kind === "c" ? u.cons + u.vowel : u.vowel;
    if (u.coda === "h") out += "h";
    else if (u.coda === "N") {
      const n = units[i + 1];
      out += n && n.kind === "c" && /^(p|ph|b|bh|m)$/.test(n.cons) ? "m" : "n";
    }
  }
  // "-गांव/-गाँव" is written "-gaon" in Latin (Gurgaon, Goregaon, Malegaon).
  return out.replace(/anv$/, "aon");
}

// ---------------------------------------------------------------- Tamil

// Stops change sound with position: [word-initial or after another consonant, after a nasal, between vowels].
const TAM_STOP: Record<string, [string, string, string]> = {
  "க": ["k", "g", "g"],
  "ச": ["ch", "j", "s"],
  "ட": ["t", "d", "d"],
  "த": ["th", "d", "d"],
  "ப": ["p", "b", "p"],
  "ற": ["r", "dr", "r"],
};
const TAM_STOP_PULLI: Record<string, string> = { "க": "k", "ச": "ch", "ட": "t", "த": "t", "ப": "p", "ற": "t" };
const TAM_CONS: Record<string, string> = {
  "ங": "ng", "ஞ": "ny", "ண": "n", "ந": "n", "ம": "m", "ன": "n",
  "ய": "y", "ர": "r", "ல": "l", "வ": "v", "ழ": "zh", "ள": "l",
  "ஷ": "sh", "ஸ": "s", "ஜ": "j", "ஹ": "h",
};
const TAM_NASAL = new Set(["ங", "ஞ", "ண", "ந", "ம", "ன"]);
const TAM_VOWEL: Record<string, string> = {
  "அ": "a", "ஆ": "a", "இ": "i", "ஈ": "i", "உ": "u", "ஊ": "u",
  "எ": "e", "ஏ": "e", "ஐ": "ai", "ஒ": "o", "ஓ": "o", "ஔ": "au",
};
const TAM_SIGN: Record<string, string> = {
  "ா": "a", "ி": "i", "ீ": "i", "ு": "u", "ூ": "u", "ெ": "e", "ே": "e", "ை": "ai", "ொ": "o", "ோ": "o", "ௌ": "au",
};
const PULLI = "\u0bcd";

function tamWord(word: string, initialCa: "ch" | "s"): string {
  const chars = [...word.normalize("NFC")];
  let out = "";
  // What came before the current consonant: start | vowel | nasal | same:<cons> | cons
  let prev: "start" | "vowel" | "nasal" | "cons" = "start";
  let prevCons = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (TAM_VOWEL[ch] !== undefined) {
      out += TAM_VOWEL[ch];
      prev = "vowel";
      prevCons = "";
      continue;
    }
    const isStop = TAM_STOP[ch] !== undefined;
    const isCons = isStop || TAM_CONS[ch] !== undefined;
    if (!isCons) continue; // ஃ, digits, stray signs
    const next = chars[i + 1];
    const pulli = next === PULLI;
    let latin: string;
    if (isStop) {
      if (pulli) latin = TAM_STOP_PULLI[ch];
      else if (prev === "cons" && prevCons === ch) latin = ch === "ற" ? "r" : TAM_STOP[ch][0]; // geminate stays hard
      else if (prev === "nasal") latin = TAM_STOP[ch][1];
      else if (prev === "vowel") latin = TAM_STOP[ch][2];
      else if (prev === "start" && ch === "ச") latin = initialCa;
      // Native Tamil words do not start with ட; the ones that do are loanwords (டெல்லி = Delhi).
      else if (prev === "start" && ch === "ட") latin = "d";
      else latin = TAM_STOP[ch][0];
    } else {
      latin = TAM_CONS[ch];
      if (pulli && (ch === "ங" || ch === "ஞ")) latin = "n";
    }
    if (pulli) {
      out += latin;
      prev = TAM_NASAL.has(ch) ? "nasal" : "cons";
      prevCons = ch;
      i++;
      continue;
    }
    if (next !== undefined && TAM_SIGN[next] !== undefined) {
      out += latin + TAM_SIGN[next];
      i++;
    } else {
      out += latin + "a";
    }
    prev = "vowel";
    prevCons = "";
  }
  return out;
}

// ---------------------------------------------------------------- public

function scriptOf(cp: number): "dev" | "tam" | null {
  if (cp >= DEV_START && cp <= DEV_END) return "dev";
  if (cp >= TAM_START && cp <= TAM_END) return "tam";
  return null;
}

export function hasIndicScript(s: string): boolean {
  for (const ch of s) {
    if (scriptOf(ch.codePointAt(0)!)) return true;
  }
  return false;
}

export interface TranslitOptions {
  /** Romanisation of word-initial Tamil ச: "ch" (Chennai) or "s" (Salem). Default "ch". */
  tamilInitialCa?: "ch" | "s";
}

/** Transliterates Devanagari and Tamil runs to Latin; everything else is passed through. */
export function transliterate(text: string, opts: TranslitOptions = {}): string {
  if (!hasIndicScript(text)) return text;
  const initialCa = opts.tamilInitialCa ?? "ch";
  let out = "";
  let run = "";
  let runScript: "dev" | "tam" | null = null;
  const flush = () => {
    if (run) out += runScript === "dev" ? devWord(run) : tamWord(run, initialCa);
    run = "";
    runScript = null;
  };
  for (const ch of text.normalize("NFC")) {
    const script = scriptOf(ch.codePointAt(0)!);
    // Danda and digits in the Devanagari block are punctuation, not letters.
    const isLetterish = script && !/[\u0964\u0965\u0966-\u096f\u0be6-\u0bef]/.test(ch);
    if (isLetterish) {
      if (runScript && runScript !== script) flush();
      runScript = script;
      run += ch;
    } else {
      flush();
      out += /[\u0964\u0965]/.test(ch) ? " " : ch;
    }
  }
  flush();
  return out;
}

/** All romanisations worth trying for a query (Tamil initial ச is ambiguous between ch and s). */
export function transliterationVariants(text: string): string[] {
  if (!hasIndicScript(text)) return [text];
  const a = transliterate(text, { tamilInitialCa: "ch" });
  const b = transliterate(text, { tamilInitialCa: "s" });
  return a === b ? [a] : [a, b];
}
