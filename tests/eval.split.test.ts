// Dev / held-out split integrity, and few-shot hygiene (no held-out text in the prompt).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FEW_SHOTS } from "@/lib/agent/fewshots";
import { loadJsonl } from "@/lib/eval/runner";
import { computeSplits, groupKey, normalizeTurn, stratumOf, type SplitsFile } from "@/lib/eval/splits";

const root = path.resolve(__dirname, "..");
const records = loadJsonl(path.join(root, "data/sample_conversations.jsonl"));
const file = JSON.parse(readFileSync(path.join(root, "data/splits.json"), "utf8")) as SplitsFile;

describe("data/splits.json", () => {
  it("is exactly what the seeded rule produces (deterministic, regenerable)", () => {
    expect(file).toEqual(computeSplits(records));
  });

  it("assigns every sample conversation, about 50/50", () => {
    expect(Object.keys(file.assignments).sort()).toEqual(records.map((r) => r.conversation_id).sort());
    expect(Math.abs(file.counts.dev - file.counts.heldout)).toBeLessThanOrEqual(10);
  });

  it("never puts identical customer text in both splits", () => {
    const seen = new Map<string, string>();
    for (const r of records) {
      const k = groupKey(r);
      const s = file.assignments[r.conversation_id];
      if (seen.has(k)) expect(seen.get(k)).toBe(s);
      else seen.set(k, s);
    }
    // Turn-level too: a held-out customer turn longer than a bare "yes" never appears in dev.
    const devTurns = new Set(records.filter((r) => file.assignments[r.conversation_id] === "dev").flatMap((r) => r.customer_turns.map(normalizeTurn)));
    const firstTurnsHeld = records.filter((r) => file.assignments[r.conversation_id] === "heldout" && r.customer_turns.length).map((r) => normalizeTurn(r.customer_turns[0]));
    expect(firstTurnsHeld.filter((t) => devTurns.has(t))).toEqual([]);
  });

  it("is stratified by gold action and language", () => {
    const groups = new Map<string, number>();
    for (const r of records) groups.set(groupKey(r), (groups.get(groupKey(r)) ?? 0) + 1);
    const per = new Map<string, { dev: number; heldout: number; maxGroup: number }>();
    for (const r of records) {
      const s = stratumOf(r);
      const x = per.get(s) ?? { dev: 0, heldout: 0, maxGroup: 0 };
      x[file.assignments[r.conversation_id]]++;
      x.maxGroup = Math.max(x.maxGroup, groups.get(groupKey(r)) ?? 1);
      per.set(s, x);
    }
    for (const [s, x] of per) expect(Math.abs(x.dev - x.heldout), s).toBeLessThanOrEqual(x.maxGroup);
    // Every gold action appears on both sides.
    for (const action of new Set(records.map((r) => r.gold.action))) {
      const sides = new Set(records.filter((r) => r.gold.action === action).map((r) => file.assignments[r.conversation_id]));
      expect([...sides].sort(), action).toEqual(["dev", "heldout"]);
    }
  });

  it("positive control: the integrity check catches a group split across sides", () => {
    const dup = records.find((r) => records.filter((x) => groupKey(x) === groupKey(r)).length > 1)!;
    const twin = records.find((x) => x !== dup && groupKey(x) === groupKey(dup))!;
    const broken = { ...file.assignments, [twin.conversation_id]: file.assignments[dup.conversation_id] === "dev" ? "heldout" : "dev" };
    const crosses = records.some((r) => records.some((x) => groupKey(x) === groupKey(r) && broken[x.conversation_id] !== broken[r.conversation_id]));
    expect(crosses).toBe(true);
  });
});

describe("few-shot examples", () => {
  it("contain no held-out customer turn (they are hand-written)", () => {
    const held = records.filter((r) => file.assignments[r.conversation_id] === "heldout").flatMap((r) => r.customer_turns.map(normalizeTurn)).filter((t) => t.split(" ").length >= 3);
    for (const shot of FEW_SHOTS) {
      const t = normalizeTurn(shot.input.maskedText);
      expect(held.includes(t), shot.input.maskedText).toBe(false);
      expect(held.some((h) => t.includes(h) || h.includes(t)), shot.input.maskedText).toBe(false);
    }
  });
});
