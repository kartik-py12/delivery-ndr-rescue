// npm run eval: replays data/sample_conversations.jsonl (and data/extra_conversations.jsonl) through
// the engine and writes eval/report.json + eval/report.md. Exits non-zero if any sample fails.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadJsonl, renderMarkdown, runEval, type EvalReport } from "../src/lib/eval/runner";

async function main() {
  const root = path.resolve(__dirname, "..");
  const samplePath = path.join(root, "data/sample_conversations.jsonl");
  const extraPath = path.join(root, "data/extra_conversations.jsonl");
  const sets: { title: string; report: EvalReport }[] = [];
  sets.push({ title: "Sample conversations (data/sample_conversations.jsonl)", report: await runEval(loadJsonl(samplePath)) });
  if (existsSync(extraPath)) sets.push({ title: "Hand-written harder set (data/extra_conversations.jsonl)", report: await runEval(loadJsonl(extraPath)) });

  const outDir = path.join(root, "eval");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify(Object.fromEntries(sets.map((s, i) => [i === 0 ? "sample" : "extra", s.report])), null, 2));
  writeFileSync(path.join(outDir, "report.md"), renderMarkdown(sets));

  for (const { title, report } of sets) {
    console.log(`\n== ${title}`);
    console.log(`conversations ${report.total} | action ${(report.actionAccuracy * 100).toFixed(1)}% | language ${(report.languageAccuracy * 100).toFixed(1)}% | guard violations ${report.guardViolations} | full pass ${(report.passRate * 100).toFixed(1)}%`);
    for (const [k, b] of Object.entries(report.byAction)) console.log(`  ${k.padEnd(15)} ${String(b.actionOk).padStart(3)}/${String(b.total).padEnd(3)} action ok, ${b.pass} full pass`);
    for (const [k, b] of Object.entries(report.byLanguage)) console.log(`  [${k}]`.padEnd(17) + ` ${String(b.actionOk).padStart(3)}/${String(b.total).padEnd(3)} action ok, ${b.pass} full pass`);
    console.log(`  LLM fallback calls ${report.llm.fallbackCalls}/${report.llm.turns} turns, est ₹${report.llm.estCostInr.toFixed(4)} (every-turn LLM would be ₹${report.llm.estCostInrIfEveryTurn.toFixed(4)})`);
    for (const f of report.failures.slice(0, 15)) console.log(`  FAIL ${f.id} [${f.action}/${f.language}] ${f.actionOk ? "" : f.actionReason} ${f.langOk === false ? f.langReason : ""} ${f.guardOk ? "" : "GUARD"}`);
  }
  console.log(`\nwrote eval/report.json and eval/report.md`);
  if (sets[0].report.failures.length > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
