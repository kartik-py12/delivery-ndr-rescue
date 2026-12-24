// Loads data/geo/pincodes.json once per server instance and builds the in-memory search index.
import { readFileSync } from "node:fs";
import path from "node:path";
import { CITY_ALIASES, STATE_ALIASES } from "./aliases";
import { asciiKey, phoneticKey } from "./normalize";
import { PINCODES_FORMAT, type PincodeFile, type PlaceKind } from "./types";

/**
 * Path of the data file, relative to the project root. Next.js must trace it into the serverless
 * bundle: next.config.ts -> outputFileTracingIncludes { "/**": ["./data/geo/pincodes.json"] }.
 */
export const PINCODES_RELATIVE_PATH = "data/geo/pincodes.json";

const TYPE_RANK: Record<string, number> = { H: 0, S: 1, B: 2 };

export interface Entity {
  id: number;
  name: string;
  kind: PlaceKind;
  /** District indexes the entity covers (one for localities/districts, several for cities). */
  districts: number[];
  state: number;
  /** Best first. */
  pins: string[];
  /** Best office type among its offices (0 = head office); 1 for districts/cities. */
  typeRank: number;
}

interface Bucket {
  /** Unique phonetic keys sorted by length. */
  keys: string[];
  /** keys[lenStart[n]] is the first key of length n. */
  lenStart: number[];
}

export interface GeoIndex {
  snapshot: string;
  states: string[];
  districts: Array<{ name: string; state: number }>;
  entities: Entity[];
  /** pincode -> [district index, names with type prefix][] */
  byPin: Map<string, Array<{ district: number; names: string[] }>>;
  exact: Map<string, number[]>; // compact key -> entity ids
  phonetic: Map<string, number[]>; // phonetic whole-name key -> entity ids
  token: Map<string, number[]>; // phonetic key of one word of a multi-word name -> entity ids
  wholeBuckets: Map<string, Bucket>;
  tokenBuckets: Map<string, Bucket>;
  /** All compact keys, sorted, for prefix search. */
  sortedCompact: string[];
  stateByKey: Map<string, number>;
  districtByKey: Map<string, number[]>;
}

let cache: GeoIndex | null = null;

/** Lowercase-ASCII key for strings already in Latin script (skips transliteration). */
function latinKey(s: string): string {
  const base = /^[\x00-\x7f]*$/.test(s) ? s : s.normalize("NFKD");
  return base
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function push(map: Map<string, number[]>, key: string, id: number) {
  if (!key) return;
  const list = map.get(key);
  if (!list) map.set(key, [id]);
  else if (list[list.length - 1] !== id) list.push(id);
}

function buildBuckets(keys: Iterable<string>): Map<string, Bucket> {
  const byFirst = new Map<string, string[]>();
  for (const k of keys) {
    if (k.length < 5) continue; // shorter keys only ever match exactly
    const list = byFirst.get(k[0]);
    if (list) list.push(k);
    else byFirst.set(k[0], [k]);
  }
  const out = new Map<string, Bucket>();
  for (const [c, list] of byFirst) {
    list.sort((a, b) => a.length - b.length);
    const lenStart: number[] = [];
    let n = 0;
    for (let i = 0; i < list.length; i++) while (n <= list[i].length) lenStart[n++] = i;
    while (n <= 64) lenStart[n++] = list.length;
    out.set(c, { keys: list, lenStart });
  }
  return out;
}

export function buildIndex(file: PincodeFile): GeoIndex {
  if (file.format !== PINCODES_FORMAT) throw new Error(`unsupported pincode file format ${file.format}`);
  const districts = file.districts.map(([name, state]) => ({ name, state }));
  const entities: Entity[] = [];
  const entityKeys: string[] = []; // latinKey of each entity's name, reused for the search maps
  const byPin: GeoIndex["byPin"] = new Map();

  // ---- localities: unique (compact name, district)
  const locByKey = new Map<string, { entity: Entity; ranks: number[] }>(); // ranks[i] = best office type at entity.pins[i]
  const districtPins = new Map<number, Map<string, number>>(); // district -> pin -> best type rank
  for (const [pin, di, joined] of file.rows) {
    const names = joined.split("|");
    let list = byPin.get(pin);
    if (!list) byPin.set(pin, (list = []));
    list.push({ district: di, names });
    let dp = districtPins.get(di);
    if (!dp) districtPins.set(di, (dp = new Map()));
    for (const tn of names) {
      const rank = TYPE_RANK[tn[0]] ?? 2;
      const name = tn.slice(1);
      const key = latinKey(name);
      const compact = key.replace(/ /g, "");
      if (!compact) continue;
      dp.set(pin, Math.min(dp.get(pin) ?? 9, rank));
      const lk = `${compact}|${di}`;
      let loc = locByKey.get(lk);
      if (!loc) {
        const entity: Entity = { id: entities.length, name, kind: "locality", districts: [di], state: districts[di].state, pins: [], typeRank: rank };
        entities.push(entity);
        entityKeys.push(key);
        locByKey.set(lk, (loc = { entity, ranks: [] }));
      }
      loc.entity.typeRank = Math.min(loc.entity.typeRank, rank);
      const at = loc.entity.pins.indexOf(pin);
      if (at < 0) {
        loc.entity.pins.push(pin);
        loc.ranks.push(rank);
      } else loc.ranks[at] = Math.min(loc.ranks[at], rank);
    }
  }
  for (const { entity, ranks } of locByKey.values()) {
    if (entity.pins.length < 2) continue;
    entity.pins = entity.pins
      .map((p, i) => [p, ranks[i]] as const)
      .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
      .map(([p]) => p);
  }

  // ---- districts and cities: pins ordered so the office named after the place comes first
  const orderAreaPins = (dis: number[], nameKeys: Set<string>): string[] => {
    // Offices named after the place come first ("Kapurthala HO" for the Kapurthala district); the
    // rest follow by numeric closeness to that pincode (neighbouring pincodes are neighbouring
    // delivery areas), then office type.
    const named = new Map<string, number>();
    for (const di of dis) {
      for (const k of nameKeys) {
        const loc = locByKey.get(`${k}|${di}`);
        loc?.entity.pins.forEach((p, i) => named.set(p, Math.min(named.get(p) ?? 9, loc.ranks[i] ?? 9)));
      }
    }
    const anchors = [...named.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([p]) => p);
    const anchor = anchors.length ? Number(anchors[0]) : null;
    const rest: Array<[string, number, number]> = [];
    const seen = new Set(anchors);
    for (const di of dis) {
      for (const [pin, rank] of districtPins.get(di) ?? []) {
        if (seen.has(pin)) continue;
        seen.add(pin);
        rest.push([pin, anchor === null ? 0 : Math.abs(Number(pin) - anchor), rank]);
      }
    }
    rest.sort((a, b) => a[1] - b[1] || a[2] - b[2] || (a[0] < b[0] ? -1 : 1));
    return [...anchors, ...rest.map(([p]) => p)];
  };

  const districtByKey = new Map<string, number[]>();
  const areaKeys = new Map<number, string[]>(); // entity id -> extra keys to index (aliases)
  districts.forEach((d, di) => {
    if (!d.name) return;
    const base = latinKey(d.name);
    push(districtByKey, base.replace(/ /g, ""), di);
    const short = base.replace(/\b(urban|rural|district|metro|city)\b/g, "").replace(/\s+/g, " ").trim();
    const keys = new Set([base.replace(/ /g, ""), short.replace(/ /g, "")]);
    const entity: Entity = { id: entities.length, name: d.name, kind: "district", districts: [di], state: d.state, pins: orderAreaPins([di], keys), typeRank: 1 };
    entities.push(entity);
    entityKeys.push(base);
    if (short && short !== base) areaKeys.set(entity.id, [short]);
  });

  const stateByKey = new Map<string, number>();
  file.states.forEach((s, si) => stateByKey.set(latinKey(s), si));
  for (const [alias, state] of Object.entries(STATE_ALIASES)) {
    const si = stateByKey.get(latinKey(state));
    if (si !== undefined) stateByKey.set(latinKey(alias), si);
  }

  for (const c of CITY_ALIASES) {
    const si = stateByKey.get(latinKey(c.state));
    if (si === undefined) continue;
    const dis = c.districts.length
      ? c.districts.flatMap((d) => (districtByKey.get(latinKey(d).replace(/ /g, "")) ?? []).filter((di) => districts[di].state === si))
      : districts.flatMap((d, di) => (d.state === si ? [di] : []));
    if (dis.length === 0) continue;
    const keys = new Set([c.name, ...c.aliases].map((a) => latinKey(a).replace(/ /g, "")));
    const entity: Entity = { id: entities.length, name: c.name, kind: "city", districts: dis, state: si, pins: orderAreaPins(dis, keys), typeRank: 1 };
    entities.push(entity);
    entityKeys.push(latinKey(c.name));
    areaKeys.set(entity.id, c.aliases);
  }

  // ---- search maps
  const exact = new Map<string, number[]>();
  const phonetic = new Map<string, number[]>();
  const token = new Map<string, number[]>();
  // Village names repeat a lot ("Rampur" x hundreds), so phonetic keys are memoised during the build.
  const phonMemo = new Map<string, string>();
  const phon = (k: string) => {
    let v = phonMemo.get(k);
    if (v === undefined) phonMemo.set(k, (v = phoneticKey(k)));
    return v;
  };
  const addKeys = (id: number, k: string) => {
    const compact = k.replace(/ /g, "");
    push(exact, compact, id);
    push(phonetic, phon(compact), id);
    const ws = k.split(" ");
    if (ws.length > 1) for (const w of ws) if (w.length >= 3 && !/^\d+$/.test(w)) push(token, phon(w), id);
  };
  for (const e of entities) {
    addKeys(e.id, entityKeys[e.id]);
    for (const extra of areaKeys.get(e.id) ?? []) addKeys(e.id, asciiKey(extra));
  }

  return {
    snapshot: file.snapshot,
    states: file.states,
    districts,
    entities,
    byPin,
    exact,
    phonetic,
    token,
    wholeBuckets: buildBuckets(phonetic.keys()),
    tokenBuckets: buildBuckets(token.keys()),
    sortedCompact: [...exact.keys()].sort(),
    stateByKey,
    districtByKey,
  };
}

/** The index, loaded from disk on first use and cached for the life of the server instance. */
export function getGeoIndex(): GeoIndex {
  if (!cache) {
    const file = JSON.parse(readFileSync(path.join(process.cwd(), PINCODES_RELATIVE_PATH), "utf8")) as PincodeFile;
    cache = buildIndex(file);
  }
  return cache;
}

/** Warm the cache (e.g. from instrumentation) so the first customer message does not pay for it. */
export function preloadGeo(): void {
  getGeoIndex();
}
