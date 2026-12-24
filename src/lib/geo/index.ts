// Place and pincode lookup over the India Post directory (data/geo/pincodes.json, GODL-India).
//
// The agent calls suggestPincodes() when a customer gives an address with no or an invalid pincode:
// it finds the place they named (misspelt, Hinglish, Devanagari or Tamil is fine) and proposes up to
// three pincodes to confirm. It never picks one silently; the TMS serviceability check still runs
// on whatever the customer confirms.
import { getGeoIndex, type GeoIndex } from "./data";
import { extractMentions, type Mention } from "./extract";
import { resolveArea, searchPlaces, type Area, type Match } from "./search";
import type { PincodeCandidate, PincodeSuggestion, SearchContext } from "./types";

export { findPlaces, lookupPincode } from "./search";
export { extractPlaceMentions } from "./extract";
export { preloadGeo, PINCODES_RELATIVE_PATH } from "./data";
export type { Place, PlaceKind, PincodeCandidate, PincodeInfo, PincodeSuggestion, SearchContext } from "./types";

const MAX_CANDIDATES = 3;
const MAX_MENTIONS = 8;
/** Minimum match quality per mention priority (weak cues like "near X" need a near-exact match). */
const MIN_QUALITY: Record<number, number> = { 3: 0.75, 2: 0.78, 1: 0.9 };
/** Places within this score of the best are offered too (same name in several districts). */
const CLOSE_SCORE = 0.06;
/** Generic words that are names of some village somewhere but never mean that on their own. */
const PART_BLOCK = /^(?:city|town|nagar|colony|lake|park|garden|market|bazar|road|east|west|north|south|central|new|old|salt|hill|hills)$/i;

interface Hit {
  mention: Mention;
  phrase: string;
  matches: Match[];
  /**
   * Needs another place in the message to back it up: a village (branch office) named without a
   * strong cue ("in X", "X mein") outside the customer's district (village names collide with
   * everyday words), or a fuzzy match on part of a longer phrase.
   */
  weak: boolean;
}

/** Shorter word n-grams of a phrase, longest first, with their start index. */
function subPhrases(words: string[]): Array<{ start: number; words: string[] }> {
  const out: Array<{ start: number; words: string[] }> = [];
  for (let n = words.length - 1; n >= 1; n--) for (let i = 0; i + n <= words.length; i++) out.push({ start: i, words: words.slice(i, i + n) });
  return out;
}

function findHits(mentions: Mention[], ctx: SearchContext, idx: GeoIndex): Hit[] {
  const hits: Hit[] = [];
  const home = resolveArea(ctx, idx);
  const accept = (phrase: string, m: Mention, part = false) => {
    const matches = searchPlaces(phrase, ctx, idx);
    const top = matches[0];
    if (!top || top.quality < (MIN_QUALITY[m.priority] ?? 0.9)) return false;
    // Very short words ("Dec", "tell") collide with village names; only an exact spelling counts.
    if (phrase.replace(/[^\p{L}]/gu, "").length <= 4 && m.priority < 3 && top.quality < 1) return false;
    if (part && (top.entity.name.replace(/[^a-z]/gi, "").length < 4 || PART_BLOCK.test(phrase))) return false;
    const e = top.entity;
    const village = m.priority < 3 && e.kind === "locality" && e.typeRank === 2 && !e.districts.some((d) => home.districts.has(d));
    // A part of a phrase ("Koramangla" of "Koramangla Bangalore") that is not a near-exact match
    // only counts next to a city that contains it ("Lake" of "Salt Lake" must not win alone).
    const weak = village || (part && top.quality < 0.9);
    hits.push({ mention: m, phrase, matches, weak });
    return true;
  };
  for (const m of mentions.slice(0, MAX_MENTIONS)) {
    if (accept(m.text, m)) continue;
    // "Koramangla Bangalore" (no comma): try the parts, without overlapping a part that matched.
    const used = new Set<number>();
    for (const part of subPhrases(m.text.split(/\s+/))) {
      const span = part.words.map((_, i) => part.start + i);
      if (span.some((i) => used.has(i))) continue;
      if (accept(part.words.join(" "), m, true)) span.forEach((i) => used.add(i));
    }
  }
  return hits;
}

function areaOf(matches: Match[]): Area {
  const e = matches[0].entity;
  return { districts: new Set(e.districts), states: new Set([e.state]) };
}

function candidatesForLocality(matches: Match[], idx: GeoIndex): PincodeCandidate[] {
  const top = matches[0];
  const out: PincodeCandidate[] = [];
  const add = (m: Match) => {
    const e = m.entity;
    const d = idx.districts[e.districts[0]];
    for (const pincode of e.pins) {
      if (out.length >= MAX_CANDIDATES) return;
      if (out.some((c) => c.pincode === pincode)) continue;
      out.push({ pincode, locality: e.name, district: d?.name ?? "", state: idx.states[e.state] ?? "" });
    }
  };
  add(top);
  // Same name elsewhere with a near-equal score: offer those too and let the customer pick.
  for (const m of matches.slice(1)) {
    if (m.entity.kind !== "locality" || top.score - m.score > CLOSE_SCORE) break;
    add(m);
  }
  // Sub-areas in the same district ("Koramangala VI Block" next to "Koramangala").
  for (const m of matches.slice(1)) {
    if (out.length >= MAX_CANDIDATES) break;
    if (m.entity.kind === "locality" && m.entity.districts[0] === top.entity.districts[0] && m.quality >= 0.75) add(m);
  }
  return out;
}

function candidatesForArea(m: Match, idx: GeoIndex): PincodeCandidate[] {
  const e = m.entity;
  const out: PincodeCandidate[] = [];
  for (const pincode of e.pins.slice(0, MAX_CANDIDATES)) {
    const rows = idx.byPin.get(pincode) ?? [];
    const row = rows.find((r) => e.districts.includes(r.district)) ?? rows[0];
    const d = row ? idx.districts[row.district] : undefined;
    out.push({ pincode, locality: row?.names[0]?.slice(1) ?? e.name, district: d?.name ?? "", state: idx.states[d?.state ?? e.state] ?? "" });
  }
  return out;
}

function relation(districts: number[], state: number, home: Area): PincodeSuggestion["relationToCurrent"] {
  if (!home.districts.size && !home.states.size) return null;
  if (districts.some((d) => home.districts.has(d))) return "same_district";
  return home.states.has(state) ? "same_state" : "other_state";
}

/**
 * Likely pincodes for the place a customer mentions in free text, given their current address
 * city/state. Returns null when the message names no recognisable place. Candidates are best
 * first (max 3) and must be confirmed with the customer; when `needsLocality` is true the place is
 * a whole city/district and the agent should ask for the area or the exact pincode.
 */
export function suggestPincodes(text: string, ctx: SearchContext = {}): PincodeSuggestion | null {
  const mentions = extractMentions(text);
  if (!mentions.length) return null;
  const idx = getGeoIndex();
  const hits = findHits(mentions, ctx, idx);
  if (!hits.length) return null;

  const isArea = (h: Hit) => h.matches[0].entity.kind !== "locality";
  const areaHits = hits.filter(isArea);
  const rank = (a: Hit, b: Hit) => b.mention.priority - a.mention.priority || b.matches[0].score - a.matches[0].score;

  // A locality beats a city named in the same message ("Koramangla, Bangalore"); the city then
  // ranks localities inside it first. A locality outside every named city is not trusted.
  let chosen: Hit | undefined;
  if (areaHits.length) {
    const extra: Area = { districts: new Set(), states: new Set() };
    for (const h of areaHits) {
      const a = areaOf(h.matches);
      a.districts.forEach((d) => extra.districts.add(d));
      a.states.forEach((s) => extra.states.add(s));
    }
    const rescored = hits
      .filter((h) => !isArea(h))
      .map((h) => ({ ...h, matches: searchPlaces(h.phrase, ctx, idx, extra) }))
      .filter((h) => {
        const top = h.matches[0];
        return top.entity.kind === "locality" && top.entity.districts.some((d) => extra.districts.has(d));
      })
      .sort(rank);
    chosen = rescored[0] ?? [...areaHits].sort(rank)[0];
  } else {
    chosen = hits.filter((h) => !h.weak).sort(rank)[0];
  }
  if (!chosen) return null;

  const top = chosen.matches[0];
  const e = top.entity;
  const area = e.kind !== "locality";
  return {
    place: chosen.phrase,
    matched: {
      name: e.name,
      kind: e.kind,
      district: e.districts.length === 1 ? idx.districts[e.districts[0]]?.name ?? "" : e.name,
      state: idx.states[e.state] ?? "",
      score: top.score,
    },
    candidates: area ? candidatesForArea(top, idx) : candidatesForLocality(chosen.matches, idx),
    needsLocality: area && e.pins.length > 1,
    totalPincodes: e.pins.length,
    relationToCurrent: relation(e.districts, e.state, resolveArea(ctx, idx)),
  };
}
