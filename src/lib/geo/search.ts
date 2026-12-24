// Place search over the India Post directory: exact, prefix, token and fuzzy (Damerau-Levenshtein
// over phonetic keys) matching, ranked by match quality, place kind and the customer's current area.
import { damerauLevenshtein, maxEdits } from "./fuzzy";
import { getGeoIndex, type Entity, type GeoIndex } from "./data";
import { asciiKey, phoneticKey } from "./normalize";
import { transliterationVariants } from "./translit";
import type { PincodeInfo, Place, SearchContext } from "./types";

const KIND_BONUS = { city: 0.06, district: 0.04 } as const;
const TYPE_BONUS = [0.03, 0.02, 0] as const; // head office, sub office, branch office
const SAME_DISTRICT_BONUS = 0.25;
const SAME_STATE_BONUS = 0.12;
const MAX_PREFIX_HITS = 60;

export interface Match {
  entity: Entity;
  /** Match quality only, 0..1. */
  quality: number;
  /** quality + kind/office/context bonuses; what results are ranked by. */
  score: number;
}

export interface Area {
  districts: Set<number>;
  states: Set<number>;
}

const areaCache = new Map<string, Area>();

/** Resolves the customer's current city/state (free text) to district and state indexes. */
export function resolveArea(ctx: SearchContext | undefined, idx: GeoIndex = getGeoIndex()): Area {
  const key = `${ctx?.city ?? ""}|${ctx?.state ?? ""}`;
  const hit = areaCache.get(key);
  if (hit) return hit;
  const area: Area = { districts: new Set(), states: new Set() };
  if (ctx?.state) {
    const si = idx.stateByKey.get(asciiKey(ctx.state));
    if (si !== undefined) area.states.add(si);
  }
  if (ctx?.city) {
    const matches = rawMatches(ctx.city, idx).filter((m) => m.quality >= 0.8);
    // Prefer a city/district reading of the customer's city; fall back to a locality's district.
    const order = (m: Match) => (m.entity.kind === "locality" ? 1 : 0);
    matches.sort((a, b) => order(a) - order(b) || b.quality - a.quality);
    const inState = area.states.size ? matches.filter((m) => area.states.has(m.entity.state)) : matches;
    const best = (inState.length ? inState : matches)[0];
    if (best) {
      for (const d of best.entity.districts) area.districts.add(d);
      area.states.add(best.entity.state);
    }
  }
  if (areaCache.size > 500) areaCache.clear();
  areaCache.set(key, area);
  return area;
}

function bucketScan(bucket: { keys: string[]; lenStart: number[] } | undefined, q: string, max: number, visit: (key: string, d: number) => void) {
  if (!bucket || max === 0) return;
  const lo = bucket.lenStart[Math.max(0, q.length - max)] ?? bucket.keys.length;
  const hi = bucket.lenStart[q.length + max + 1] ?? bucket.keys.length;
  for (let i = lo; i < hi; i++) {
    const k = bucket.keys[i];
    const d = damerauLevenshtein(q, k, max);
    if (d <= max) visit(k, d);
  }
}

/** Every entity that plausibly matches the query, with match quality (no context bonuses). */
function rawMatches(query: string, idx: GeoIndex): Match[] {
  const best = new Map<number, number>();
  const offer = (ids: number[] | undefined, quality: number) => {
    if (!ids) return;
    for (const id of ids) if ((best.get(id) ?? 0) < quality) best.set(id, quality);
  };

  for (const variant of transliterationVariants(query)) {
    const words = asciiKey(variant).split(" ").filter(Boolean);
    const compact = words.join("");
    if (compact.length < 3 || /^\d+$/.test(compact)) continue;
    const qp = phoneticKey(compact);
    const edits = maxEdits(qp.length);

    offer(idx.exact.get(compact), 1);
    offer(idx.phonetic.get(qp), 0.96);

    // whole-name fuzzy
    bucketScan(idx.wholeBuckets.get(qp[0]), qp, edits, (k, d) => {
      if (d === 0) return;
      offer(idx.phonetic.get(k), 0.9 - 0.06 * d - (0.25 * d) / Math.max(qp.length, k.length));
    });

    // prefix: "Koramangala" -> "Koramangala VI Block"
    if (compact.length >= 4) {
      const arr = idx.sortedCompact;
      let lo = 0;
      let hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < compact) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo, n = 0; i < arr.length && n < MAX_PREFIX_HITS && arr[i].startsWith(compact); i++, n++) {
        if (arr[i] === compact) continue;
        offer(idx.exact.get(arr[i]), 0.7 + 0.15 * (compact.length / arr[i].length));
      }
    }

    // one word of a multi-word name: "Kapurthala" -> "Kanjli Road Kapurthala"
    if (words.length === 1) {
      offer(idx.token.get(qp), 0.78);
      bucketScan(idx.tokenBuckets.get(qp[0]), qp, edits, (k, d) => {
        if (d > 0) offer(idx.token.get(k), 0.72 - 0.06 * d);
      });
    } else {
      // every word of the query appears in the name: "nagar gandhi", "south city gurgaon"
      const lists = words.filter((w) => w.length >= 3 && !/^\d+$/.test(w)).map((w) => idx.token.get(phoneticKey(w)) ?? []);
      if (lists.length >= 2) {
        const [first, ...rest] = lists.sort((a, b) => a.length - b.length);
        const sets = rest.map((l) => new Set(l));
        offer(first.filter((id) => sets.every((s) => s.has(id))), 0.8);
      }
    }
  }
  return [...best.entries()].map(([id, quality]) => ({ entity: idx.entities[id], quality, score: quality }));
}

/**
 * Ranked matches for a place name (internal form of findPlaces, keeps entity references).
 * `extra` adds districts/states to the customer's area (e.g. a city named elsewhere in the message).
 */
export function searchPlaces(query: string, ctx?: SearchContext, idx: GeoIndex = getGeoIndex(), extra?: Area): Match[] {
  const base = resolveArea(ctx, idx);
  const area: Area = extra
    ? { districts: new Set([...base.districts, ...extra.districts]), states: new Set([...base.states, ...extra.states]) }
    : base;
  const matches = rawMatches(query, idx);
  for (const m of matches) {
    const e = m.entity;
    let s = m.quality;
    s += e.kind === "locality" ? TYPE_BONUS[e.typeRank] ?? 0 : KIND_BONUS[e.kind];
    if (e.districts.some((d) => area.districts.has(d))) s += SAME_DISTRICT_BONUS;
    else if (area.states.has(e.state)) s += SAME_STATE_BONUS;
    if (ctx?.state && area.states.size && !area.states.has(e.state)) s -= 0.05;
    m.score = Math.round(s * 1000) / 1000;
  }
  matches.sort((a, b) => b.score - a.score || b.quality - a.quality || a.entity.pins.length - b.entity.pins.length || a.entity.id - b.entity.id);
  return matches;
}

export function toPlace(m: Match, idx: GeoIndex = getGeoIndex()): Place {
  const e = m.entity;
  const district = e.districts.length === 1 ? idx.districts[e.districts[0]]?.name ?? "" : e.name;
  return { name: e.name, kind: e.kind, district, state: idx.states[e.state] ?? "", pincodes: e.pins, score: m.score };
}

/**
 * Places matching a (possibly misspelled, possibly Devanagari/Tamil) place name, best first.
 * `opts.city` / `opts.state` are the customer's current address and rank nearby places first.
 */
export function findPlaces(query: string, opts: { city?: string; state?: string; limit?: number } = {}): Place[] {
  const idx = getGeoIndex();
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
  return searchPlaces(query, opts, idx)
    .slice(0, limit)
    .map((m) => toPlace(m, idx));
}

/** Reverse lookup: the localities, district and state of a pincode, or null if it does not exist. */
export function lookupPincode(pin: string): PincodeInfo | null {
  const p = String(pin ?? "").trim();
  if (!/^[1-9]\d{5}$/.test(p)) return null;
  const idx = getGeoIndex();
  const rows = idx.byPin.get(p);
  if (!rows?.length) return null;
  // Main district: the row with the best office, then the most offices.
  const rank = (names: string[]) => Math.min(...names.map((n) => "HSB".indexOf(n[0])));
  const main = [...rows].sort((a, b) => rank(a.names) - rank(b.names) || b.names.length - a.names.length)[0];
  const localities = [...new Set([main, ...rows.filter((r) => r !== main)].flatMap((r) => r.names.map((n) => n.slice(1))))];
  const d = idx.districts[main.district];
  return { pincode: p, localities, district: d?.name ?? "", state: idx.states[d?.state ?? -1] ?? "" };
}
