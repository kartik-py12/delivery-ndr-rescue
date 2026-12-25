// Labelled conversations by split name, for the admin eval route and the scripts.
//   dev | heldout | all      data/sample_conversations.jsonl (split by data/splits.json)
//   extra                    data/extra_conversations.jsonl
//   messy | messy_hidden     data/messy_conversations.jsonl, dev / held-back part
//   kartik                   data/kartik_calls.jsonl: replays of the founder's real calls with outcome checks

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ConvRecord } from "./runner";
import type { SplitsFile } from "./splits";

export const EVAL_SPLITS = ["dev", "heldout", "all", "extra", "messy", "messy_hidden", "kartik"] as const;
export type EvalSplit = (typeof EVAL_SPLITS)[number];

function parse(file: string): ConvRecord[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ConvRecord);
}

export function loadSplitRecords(split: EvalSplit, root = process.cwd()): ConvRecord[] {
  const data = (f: string) => path.join(root, "data", f);
  if (split === "extra") return existsSync(data("extra_conversations.jsonl")) ? parse(data("extra_conversations.jsonl")) : [];
  if (split === "kartik") return existsSync(data("kartik_calls.jsonl")) ? parse(data("kartik_calls.jsonl")) : [];
  if (split === "messy" || split === "messy_hidden") {
    const part = split === "messy" ? "dev" : "hidden";
    return existsSync(data("messy_conversations.jsonl")) ? parse(data("messy_conversations.jsonl")).filter((r) => r.split === part) : [];
  }
  const all = parse(data("sample_conversations.jsonl"));
  if (split === "all") return all;
  const splits = JSON.parse(readFileSync(data("splits.json"), "utf8")) as SplitsFile;
  return all.filter((r) => splits.assignments[r.conversation_id] === split);
}
