// npx tsx scripts/eval-split.ts: (re)writes data/splits.json, the dev / held-out split of the 300
// sample conversations. Deterministic: running it again gives the same file. Rule: src/lib/eval/splits.ts.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { loadJsonl } from "../src/lib/eval/runner";
import { computeSplits } from "../src/lib/eval/splits";

const root = path.resolve(__dirname, "..");
const records = loadJsonl(path.join(root, "data/sample_conversations.jsonl"));
const splits = computeSplits(records);
writeFileSync(path.join(root, "data/splits.json"), JSON.stringify(splits, null, 2) + "\n");
console.log(`wrote data/splits.json: dev ${splits.counts.dev}, heldout ${splits.counts.heldout}`);
