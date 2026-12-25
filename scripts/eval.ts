// npm run eval [-- --split dev|heldout|all] [--mode rules|hybrid|llm_first] [--variant skills|combined]
//                [--understander stub|none|null] [--set sample|extra|messy|all|kartik]
// Replays data/sample_conversations.jsonl (split-filtered via data/splits.json) and
// data/extra_conversations.jsonl through the engine, offline, and writes eval/report.json +
// eval/report.md. The real LLM never runs here (no key on this machine): use scripts/eval-remote.ts.
// data/messy_conversations.jsonl (--set messy, also part of all) is reported as two sections, dev and
// hidden (--split dev = messy dev only, heldout = messy hidden only), with slices per language,
// reason and write/no-write. It is a measurement: its failures never change the exit code.
// --set kartik (not part of all): replays of the founder's real calls with outcome checks
// (data/kartik_calls.jsonl), a measurement like messy. Conductor runs need the real model: use
// GET /api/admin/eval?split=kartik&engine=conductor on the deployment.
// Exits non-zero if a rules-mode run fails any sample conversation.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NluMode, PromptVariant } from "../src/lib/agent/types";
import { aggregate, loadJsonl, messyBreakdown, renderMarkdown, renderMessyMarkdown, runConversation, runEval, type ConvRecord, type ConvResult, type EvalReport, type MessyBreakdown, type UnderstanderKind } from "../src/lib/eval/runner";
import type { SplitsFile } from "../src/lib/eval/splits";

function arg(name: string, allowed: string[], fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (!allowed.includes(v)) throw new Error(`--${name} must be one of ${allowed.join("|")} (got ${v})`);
  return v;
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const split = arg("split", ["dev", "heldout", "all"], "all");
  const mode = arg("mode", ["rules", "hybrid", "llm_first"], "rules") as NluMode;
  const variant = arg("variant", ["skills", "combined"], "skills") as PromptVariant;
  const understander = arg("understander", ["stub", "none", "null"], mode === "rules" ? "none" : "stub") as UnderstanderKind;
  const which = arg("set", ["sample", "extra", "messy", "all", "kartik"], "all");
  const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;

  const splits = JSON.parse(readFileSync(path.join(root, "data/splits.json"), "utf8")) as SplitsFile;
  const inSplit = (r: ConvRecord) => split === "all" || splits.assignments[r.conversation_id] === split;
  const opts = { mode, variant, understander, split };

  const sets: { title: string; key: string; report: EvalReport; messy?: MessyBreakdown }[] = [];
  if (which === "sample" || which === "all") {
    const recs = loadJsonl(path.join(root, "data/sample_conversations.jsonl")).filter(inSplit);
    sets.push({ title: `Sample conversations, split ${split} (${recs.length})`, key: "sample", report: await runEval(recs, opts) });
  }
  const extraPath = path.join(root, "data/extra_conversations.jsonl");
  if ((which === "extra" || which === "all") && existsSync(extraPath)) {
    const extra = loadJsonl(extraPath);
    for (const src of [...new Set(extra.map((r) => r.source ?? "handwritten"))]) {
      const recs = extra.filter((r) => (r.source ?? "handwritten") === src);
      sets.push({ title: `Hand-written set "${src}" (${recs.length})`, key: `extra:${src}`, report: await runEval(recs, { ...opts, split: src }) });
    }
  }

  const messyPath = path.join(root, "data/messy_conversations.jsonl");
  if ((which === "messy" || which === "all") && existsSync(messyPath)) {
    const messy = loadJsonl(messyPath);
    const parts = split === "dev" ? ["dev"] : split === "heldout" ? ["hidden"] : ["dev", "hidden"];
    for (const part of parts) {
      const recs = messy.filter((r) => r.split === part);
      const results: ConvResult[] = [];
      for (const r of recs) results.push(await runConversation(r, opts));
      const report = aggregate(results, recs, { ...opts, split: `messy_${part}` });
      sets.push({ title: `Messy set, ${part} (${recs.length})`, key: `messy:${part}`, report, messy: messyBreakdown(results) });
    }
  }

  const kartikPath = path.join(root, "data/kartik_calls.jsonl");
  if (which === "kartik" && existsSync(kartikPath)) {
    const recs = loadJsonl(kartikPath);
    sets.push({ title: `Kartik's real calls, replayed (${recs.length})`, key: "kartik", report: await runEval(recs, { ...opts, split: "kartik" }) });
  }

  const outDir = path.join(root, "eval");
  mkdirSync(outDir, { recursive: true });
  const base = out ?? (mode === "rules" && split === "all" && which === "all" ? "report" : `report-${which === "messy" || which === "kartik" ? `${which}-` : ""}${mode}-${understander}-${variant}-${split}`);
  const first = sets[0]?.report;
  const json: Record<string, unknown> = Object.fromEntries(sets.map((s) => [s.key, s.messy ? { ...s.report, slices: s.messy } : s.report]));
  // Top-level summary in the shape the ops console reads (overall / byAction / byLanguage / failures).
  if (first) {
    json.overall = { correct: Math.round(first.passRate * first.total), total: first.total };
    json.byAction = Object.fromEntries(Object.entries(first.byAction).map(([k, b]) => [k, { correct: b.pass, total: b.total }]));
    json.byLanguage = Object.fromEntries(Object.entries(first.byLanguage).map(([k, b]) => [k, { correct: b.pass, total: b.total }]));
    json.failures = first.failures.map((f) => ({ id: f.id, expected: f.action, got: f.writes.map((w) => w.type).join(",") || f.finalPhase, language: f.language, note: f.actionReason || f.langReason }));
    json.mode = mode;
    json.variant = variant;
    json.split = split;
  }
  writeFileSync(path.join(outDir, `${base}.json`), JSON.stringify(json, null, 2));
  const md = [renderMarkdown(sets), ...sets.filter((s) => s.messy).map((s) => renderMessyMarkdown(s.title, s.messy!))].join("\n\n");
  writeFileSync(path.join(outDir, `${base}.md`), md);

  for (const { title, report, messy } of sets) {
    console.log(`\n== ${title} [mode ${report.mode}, understander ${report.understander}, prompt ${report.variant}]`);
    console.log(`conversations ${report.total} | action ${(report.actionAccuracy * 100).toFixed(1)}% | language ${(report.languageAccuracy * 100).toFixed(1)}% | guard violations ${report.guardViolations} | full pass ${(report.passRate * 100).toFixed(1)}%`);
    for (const [k, b] of Object.entries(report.byAction)) console.log(`  ${k.padEnd(15)} ${String(b.actionOk).padStart(3)}/${String(b.total).padEnd(3)} action ok, ${b.pass} full pass`);
    for (const [k, b] of Object.entries(report.byLanguage)) console.log(`  [${k}]`.padEnd(17) + ` ${String(b.actionOk).padStart(3)}/${String(b.total).padEnd(3)} action ok, ${b.pass} full pass`);
    console.log(`  LLM calls ${report.llm.calls}/${report.llm.turns} turns (${report.llm.failures} failed), ${report.llm.estimated ? "est " : ""}₹${report.llm.estCostInr.toFixed(4)}, p50 ${report.llm.latencyP50Ms ?? "–"} ms p95 ${report.llm.latencyP95Ms ?? "–"} ms`);
    if (messy) {
      console.log(`  full pass + apology heuristic ${messy.strictPass}/${messy.total}`);
      console.log(`  wrote when no write allowed ${messy.writeWhenNone} | missed write ${messy.missedWrite} | wrong write ${messy.wrongWrite} | apology (keyword) ${messy.apology.hit}/${messy.apology.expected}`);
      for (const [label, buckets] of [["lang", messy.byLanguage], ["reason", messy.byReason], ["expected", messy.byExpected]] as const)
        for (const [k, b] of Object.entries(buckets)) console.log(`  ${label}:${k}`.padEnd(36) + ` ${String(b.actionOk).padStart(3)}/${String(b.total).padEnd(3)} action ok, ${b.pass} full pass`);
    }
    for (const f of report.failures.slice(0, messy ? 100 : 25)) console.log(`  FAIL ${f.id} [${f.action}/${f.language}] ${f.actionOk ? "" : f.actionReason} ${f.langOk === false ? f.langReason : ""} ${f.guardOk ? "" : "GUARD"}`);
  }
  console.log(`\nwrote eval/${base}.json and eval/${base}.md`);
  if (mode === "rules" && (which === "sample" || which === "all") && sets[0]?.report.failures.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
