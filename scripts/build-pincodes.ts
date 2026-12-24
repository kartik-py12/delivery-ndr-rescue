/**
 * Builds data/geo/pincodes.json (+ data/geo/SOURCE.md) from the India Post "All India Pincode
 * Directory" (data.gov.in, Government Open Data License - India).
 *
 *   npx tsx scripts/build-pincodes.ts                 # default: GODL-licensed mirror on npm (see SOURCE)
 *   npx tsx scripts/build-pincodes.ts --csv file.csv  # the official data.gov.in CSV export
 *   npx tsx scripts/build-pincodes.ts --records records.json.gz   # a local copy of the mirror's file
 *
 * Output: one row per (pincode, district) with the cleaned locality names of its post offices,
 * prefixed with the office type (H = head office, S = sub office, B = branch office).
 * Search keys are derived from these names at load time by the same normalize.ts functions,
 * which keeps the file ~half the size of storing the keys too.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { cleanOfficeName, titleCase } from "../src/lib/geo/normalize";
import { PINCODES_FORMAT, type PincodeFile } from "../src/lib/geo/types";

const MIRROR = {
  name: "@devzoy/indian-pincode-geo",
  version: "2.1.0",
  file: "package/data/records.json.gz",
};
const OUT_DIR = path.join(process.cwd(), "data", "geo");

interface Office {
  pincode: string;
  name: string; // raw office name
  type: "H" | "S" | "B";
  district: string; // upper case as published
  state: string; // upper case as published
}

interface Loaded {
  offices: Office[];
  skipped: number;
  sourceLine: string;
  snapshot: string;
}

// ------------------------------------------------------------------ inputs

/** Minimal ustar reader: returns the bytes of one member of a .tgz. */
function readTarMember(tgz: Buffer, member: string): Buffer {
  const tar = gunzipSync(tgz);
  let off = 0;
  while (off + 512 <= tar.length) {
    const header = tar.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const field = (a: number, b: number) => {
      const raw = header.subarray(a, b).toString("utf8");
      const nul = raw.indexOf("\0");
      return nul < 0 ? raw : raw.slice(0, nul);
    };
    const name = field(0, 100);
    const prefix = field(345, 500);
    const size = parseInt(field(124, 136).trim() || "0", 8);
    const full = prefix ? `${prefix}/${name}` : name;
    off += 512;
    if (full === member) return tar.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
  }
  throw new Error(`${member} not found in archive`);
}

async function fetchMirror(): Promise<Buffer> {
  const metaUrl = `https://registry.npmjs.org/${MIRROR.name}/${MIRROR.version}`;
  const metaRes = await fetch(metaUrl);
  if (!metaRes.ok) throw new Error(`registry metadata: HTTP ${metaRes.status}`);
  const meta = (await metaRes.json()) as { dist: { tarball: string; integrity: string } };
  const res = await fetch(meta.dist.tarball);
  if (!res.ok) throw new Error(`tarball: HTTP ${res.status}`);
  const tgz = Buffer.from(await res.arrayBuffer());
  // The registry publishes an SRI hash; refuse a tarball that does not match it.
  const [algo, expected] = meta.dist.integrity.split("-", 2);
  const actual = createHash(algo).update(tgz).digest("base64");
  if (actual !== expected) throw new Error("tarball integrity check failed");
  return readTarMember(tgz, MIRROR.file);
}

function loadMirrorRecords(gz: Buffer): Loaded {
  const d = JSON.parse(gunzipSync(gz).toString("utf8")) as {
    version: string;
    districts: string[];
    states: string[];
    records: Array<[string, string, number, number, number, number, ...unknown[]]>;
  };
  const types = ["H", "S", "B"] as const;
  const offices: Office[] = [];
  let skipped = 0;
  for (const [pincode, name, type, , di, si] of d.records) {
    if (!/^[1-9]\d{5}$/.test(pincode) || si < 0 || !types[type]) {
      skipped++;
      continue;
    }
    offices.push({ pincode, name, type: types[type], district: di < 0 ? "" : d.districts[di], state: d.states[si] });
  }
  return {
    offices,
    skipped,
    snapshot: d.version.replace(/\./g, "-"),
    sourceLine: `npm package ${MIRROR.name}@${MIRROR.version} (file ${MIRROR.file}, India Post snapshot ${d.version}), integrity-checked against the npm registry`,
  };
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** The official CSV (columns: circlename, regionname, divisionname, officename, pincode, officetype, delivery, district, statename, ...). */
function loadOfficialCsv(file: string): Loaded {
  const rows = parseCsv(readFileSync(file, "utf8"));
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error(`CSV is missing column ${n}`);
    return i;
  };
  const [cName, cPin, cType, cDist, cState] = ["officename", "pincode", "officetype", "district", "statename"].map(col);
  const offices: Office[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const pincode = (r[cPin] ?? "").trim();
    const t = (r[cType] ?? "").trim().toUpperCase();
    const type = t === "HO" ? "H" : t === "BO" ? "B" : t === "SO" || t === "PO" ? "S" : null;
    const state = (r[cState] ?? "").trim().toUpperCase();
    if (!/^[1-9]\d{5}$/.test(pincode) || !type || !state || state === "NA") {
      skipped++;
      continue;
    }
    offices.push({ pincode, name: r[cName].trim(), type, district: (r[cDist] ?? "").trim().toUpperCase(), state });
  }
  return { offices, skipped, snapshot: "unknown", sourceLine: `official data.gov.in CSV export (${path.basename(file)})` };
}

// ------------------------------------------------------------------ build

function build(src: Loaded): PincodeFile {
  const stateIdx = new Map<string, number>();
  const districtIdx = new Map<string, number>();
  const states: string[] = [];
  const districts: Array<[string, number]> = [];
  const rank = { H: 0, S: 1, B: 2 } as const;
  // (pincode, district idx) -> cleaned name (lower) -> best [type, display]
  const rows = new Map<string, Map<string, ["H" | "S" | "B", string]>>();

  for (const o of src.offices) {
    let si = stateIdx.get(o.state);
    if (si === undefined) {
      si = states.push(titleCase(o.state)) - 1;
      stateIdx.set(o.state, si);
    }
    const dkey = `${o.district}|${o.state}`;
    let di = districtIdx.get(dkey);
    if (di === undefined) {
      di = districts.push([titleCase(o.district), si]) - 1;
      districtIdx.set(dkey, di);
    }
    const name = cleanOfficeName(o.name, [o.district, o.state, titleCase(o.district), titleCase(o.state)]);
    if (!name) continue;
    const rkey = `${o.pincode}|${di}`;
    let names = rows.get(rkey);
    if (!names) rows.set(rkey, (names = new Map()));
    const k = name.toLowerCase();
    const cur = names.get(k);
    if (!cur || rank[o.type] < rank[cur[0]]) names.set(k, [o.type, name]);
  }

  const out: PincodeFile["rows"] = [];
  for (const [rkey, names] of rows) {
    const [pincode, di] = rkey.split("|");
    const list = [...names.values()].sort((a, b) => rank[a[0]] - rank[b[0]] || a[1].localeCompare(b[1]));
    out.push([pincode, Number(di), list.map(([t, n]) => t + n).join("|")]);
  }
  out.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  return { format: PINCODES_FORMAT, snapshot: src.snapshot, source: src.sourceLine, states, districts, rows: out };
}

function sourceMd(file: PincodeFile, stats: { offices: number; skipped: number; bytes: number }): string {
  const pins = new Set(file.rows.map((r) => r[0])).size;
  const localities = file.rows.reduce((n, r) => n + r[2].split("|").length, 0);
  return `# data/geo - source and licence

\`pincodes.json\` is generated by \`npx tsx scripts/build-pincodes.ts\`; do not edit it by hand.

## Dataset

- **Dataset:** All India Pincode Directory (till last month)
- **Publisher:** Department of Posts, Ministry of Communications, Government of India
- **Platform:** Open Government Data (OGD) Platform India - https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month
- **Licence:** Government Open Data License - India (GODL-India), https://www.data.gov.in/Godl (released under NDSAP). Commercial and non-commercial use and derivative works are permitted with attribution.
- **Snapshot:** ${file.snapshot}
- **Retrieved via:** ${file.source}. data.gov.in itself was not reachable from the build machine (its API also needs a key), so the build reads a republication of the same official dataset; that package's DATA_LICENSE.md states the data is the data.gov.in resource above under GODL-India, and its code (not used here) is MIT. To rebuild from the official export instead: \`npx tsx scripts/build-pincodes.ts --csv <all_india_pincode.csv>\`.

## Required attribution

> Department of Posts, Ministry of Communications, Government of India, All India Pincode Directory till last month, Open Government Data (OGD) Platform India, https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month. Released under NDSAP and licensed under Government Open Data License - India: https://www.data.gov.in/Godl

## Adapted work notice

This file is an adapted work. Changes: office-type words (B.O/S.O/H.O/GPO), parenthetical and trailing district/state qualifiers removed from office names; common abbreviations expanded (Ngr, Rd, Mkt, Bk, ...); names title-cased and de-duplicated per pincode and district; coordinates, delivery status, circle/region/division dropped. No personal data.

## Contents

- ${stats.offices.toLocaleString("en-IN")} post-office records read, ${stats.skipped} skipped (bad pincode or no state)
- ${pins.toLocaleString("en-IN")} pincodes, ${file.rows.length.toLocaleString("en-IN")} pincode-district rows, ${localities.toLocaleString("en-IN")} locality names, ${file.districts.length} districts, ${file.states.length} states/UTs
- ${(stats.bytes / 1024 / 1024).toFixed(2)} MB on disk

Format \`${PINCODES_FORMAT}\`: \`states[i]\`, \`districts[i] = [name, stateIndex]\`, \`rows[i] = [pincode, districtIndex, "Tname|Tname|..."]\` where T is H (head office), S (sub office) or B (branch office).

\`src/lib/geo/aliases.ts\` (city names, renamed cities, state abbreviations) is hand-written and not part of the dataset.
`;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const csv = opt("--csv");
  const records = opt("--records");
  const loaded = csv ? loadOfficialCsv(csv) : loadMirrorRecords(records ? readFileSync(records) : await fetchMirror());
  const file = build(loaded);
  mkdirSync(OUT_DIR, { recursive: true });
  const json = JSON.stringify(file);
  writeFileSync(path.join(OUT_DIR, "pincodes.json"), json);
  const stats = { offices: loaded.offices.length, skipped: loaded.skipped, bytes: Buffer.byteLength(json) };
  writeFileSync(path.join(OUT_DIR, "SOURCE.md"), sourceMd(file, stats));
  console.log(`wrote data/geo/pincodes.json: ${file.rows.length} rows, ${(stats.bytes / 1024 / 1024).toFixed(2)} MB`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
