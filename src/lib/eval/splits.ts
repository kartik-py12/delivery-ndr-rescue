// Dev / held-out split of the sample conversations. We tune ONLY on dev; held-out is for measuring.
//
// Rule (deterministic, seeded):
//  1. Group conversations by their normalised customer turns (lowercase, collapsed whitespace,
//     joined with " || "). Identical customer text therefore never sits in both splits. Many
//     sample conversations are duplicates, so this matters: without it held-out would leak.
//     Empty transcripts (no customer text at all: the no-reply cases) carry nothing to leak, so
//     they are grouped by reason + language instead, which keeps no-reply cases in both splits.
//  2. Each group's stratum is its majority (gold action, language).
//  3. Groups are visited stratum by stratum, largest first, ties by a seeded FNV-1a hash, and each
//     goes to whichever split has fewer conversations of that stratum so far (ties: fewer overall,
//     then the hash bit). That gives ~50/50 per stratum without ever splitting a group.

import type { ConvRecord } from "./runner";

export type SplitName = "dev" | "heldout";

export interface SplitsFile {
  version: 1;
  seed: string;
  rule: string;
  counts: Record<SplitName, number>;
  assignments: Record<string, SplitName>;
}

export const SPLIT_SEED = "dellivery-ndr-2026";

export const SPLIT_RULE =
  "Group by normalised customer_turns (lowercase, collapsed spaces, ' || ' join; empty transcripts grouped by reason+language); " +
  "stratum = majority (gold action, language); groups visited per stratum, largest first, ties by seeded FNV-1a hash; " +
  "each group goes to the split with fewer conversations of its stratum (ties: fewer overall, then hash bit).";

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function normalizeTurn(t: string): string {
  return t.toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim();
}

export function groupKey(rec: Pick<ConvRecord, "customer_turns" | "reason_code" | "language">): string {
  if (rec.customer_turns.length === 0) return `<empty>|${rec.reason_code}|${rec.language}`;
  return rec.customer_turns.map(normalizeTurn).join(" || ");
}

export function stratumOf(rec: Pick<ConvRecord, "gold" | "language">): string {
  return `${rec.gold.action}|${rec.language}`;
}

export function computeSplits(records: ConvRecord[], seed = SPLIT_SEED): SplitsFile {
  const groups = new Map<string, ConvRecord[]>();
  for (const r of records) {
    const k = groupKey(r);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const entries = [...groups.entries()].map(([key, recs]) => {
    const tally = new Map<string, number>();
    for (const r of recs) tally.set(stratumOf(r), (tally.get(stratumOf(r)) ?? 0) + 1);
    const stratum = [...tally.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    return { key, recs, stratum, hash: fnv1a(`${seed}:${key}`) };
  });
  entries.sort((a, b) => (a.stratum < b.stratum ? -1 : a.stratum > b.stratum ? 1 : b.recs.length - a.recs.length || a.hash - b.hash));

  const perStratum = new Map<string, Record<SplitName, number>>();
  const total: Record<SplitName, number> = { dev: 0, heldout: 0 };
  const assignments: Record<string, SplitName> = {};
  for (const e of entries) {
    const c = perStratum.get(e.stratum) ?? { dev: 0, heldout: 0 };
    let pick: SplitName;
    if (c.dev !== c.heldout) pick = c.dev < c.heldout ? "dev" : "heldout";
    else if (total.dev !== total.heldout) pick = total.dev < total.heldout ? "dev" : "heldout";
    else pick = e.hash & 1 ? "heldout" : "dev";
    c[pick] += e.recs.length;
    total[pick] += e.recs.length;
    perStratum.set(e.stratum, c);
    for (const r of e.recs) assignments[r.conversation_id] = pick;
  }
  const sorted = Object.fromEntries(Object.entries(assignments).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { version: 1, seed, rule: SPLIT_RULE, counts: total, assignments: sorted };
}
