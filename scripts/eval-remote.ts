// Runs the eval against a deployment, where the real LLM key lives, through POST /api/admin/eval.
//
//   EVAL_BASE_URL=https://<deployment> CRON_SECRET=... npx tsx scripts/eval-remote.ts \
//     [--splits dev,heldout] [--modes llm_first] [--variants skills] [--limit 25] [--engine rules|conductor]
//
// Env: EVAL_BUDGET_INR (default 30): hard stop once the cumulative LLM cost reported by the server
// passes it (checked after every batch; one batch of 25 conversations costs well under ₹2).
// Writes eval/report-llm.json and eval/report-llm.md (split × action × language, cost, latency).

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NluMode, PromptVariant } from "../src/lib/agent/types";
import { aggregate, type ConvResult, type EvalReport } from "../src/lib/eval/runner";

interface BatchResponse {
  total: number;
  next_offset: number | null;
  pending_ids: string[];
  errors: Record<string, string>;
  elapsed_ms: number;
  usage: { calls: number; failures: number; inputTokens: number; outputTokens: number; costInr: number };
  results: ConvResult[];
  model: string;
}

function list(name: string, fallback: string): string[] {
  const i = process.argv.indexOf(`--${name}`);
  return (i >= 0 ? process.argv[i + 1] : fallback).split(",").map((s) => s.trim()).filter(Boolean);
}

function summarize(results: ConvResult[], mode: NluMode, variant: PromptVariant, split: string, model: string): EvalReport {
  const recs = results.map((x) => ({ customer_turns: x.transcript.filter((l) => l.from === "customer").map((l) => l.text) }));
  return aggregate(results, recs, { mode, variant, split, model, label: mode === "rules" ? "none" : "sarvam" });
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

async function main() {
  const base = (process.env.EVAL_BASE_URL ?? "").replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET ?? "";
  if (!base || !secret) throw new Error("Set EVAL_BASE_URL and CRON_SECRET.");
  const budget = Number(process.env.EVAL_BUDGET_INR ?? 30);
  const splits = list("splits", "dev,heldout");
  const modes = list("modes", "llm_first") as NluMode[];
  const variants = list("variants", "skills") as PromptVariant[];
  const limit = Math.min(25, Number(list("limit", "25")[0]) || 25);
  const engine = list("engine", "rules")[0];
  if (engine !== "rules" && engine !== "conductor") throw new Error("--engine must be rules or conductor");

  let spent = 0;
  let stopped: string | null = null;
  const runs: { split: string; mode: NluMode; variant: PromptVariant; model: string; report: EvalReport; wallMs: number; errors: Record<string, string> }[] = [];

  async function call(body: Record<string, unknown>): Promise<BatchResponse> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${base}/api/admin/eval`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
      });
      if (res.ok) return (await res.json()) as BatchResponse;
      const text = (await res.text()).slice(0, 300);
      if (attempt >= 3 || res.status < 500) throw new Error(`HTTP ${res.status}: ${text}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }

  outer: for (const mode of modes) {
    for (const variant of mode === "rules" ? (["skills"] as PromptVariant[]) : variants) {
      for (const split of splits) {
        const results: ConvResult[] = [];
        const errors: Record<string, string> = {};
        let model = "";
        const t0 = Date.now();
        let offset: number | null = 0;
        while (offset !== null) {
          const r: BatchResponse = await call({ split, mode, variant, offset, limit, engine });
          model = r.model;
          results.push(...r.results);
          Object.assign(errors, r.errors);
          spent += r.usage.costInr;
          let pending = r.pending_ids;
          for (let tries = 0; pending.length && tries < 3 && spent <= budget; tries++) {
            const again: BatchResponse = await call({ split, mode, variant, offset, limit, ids: pending, engine });
            results.push(...again.results);
            Object.assign(errors, again.errors);
            spent += again.usage.costInr;
            pending = again.pending_ids;
          }
          console.log(`${mode}/${variant}/${split}: ${results.length}/${r.total} done, ₹${spent.toFixed(3)} spent, batch ${r.elapsed_ms} ms`);
          if (spent > budget) {
            stopped = `budget ₹${budget} exceeded (₹${spent.toFixed(3)}) during ${mode}/${variant}/${split}`;
            runs.push({ split, mode, variant, model, report: summarize(results, mode, variant, split, model), wallMs: Date.now() - t0, errors });
            break outer;
          }
          offset = r.next_offset;
        }
        runs.push({ split, mode, variant, model, report: summarize(results, mode, variant, split, model), wallMs: Date.now() - t0, errors });
      }
    }
  }

  const outDir = path.join(path.resolve(__dirname, ".."), "eval");
  mkdirSync(outDir, { recursive: true });
  const json = { generatedAt: new Date().toISOString(), base: new URL(base).host, engine, budgetInr: budget, spentInr: spent, stopped, runs };
  writeFileSync(path.join(outDir, "report-llm.json"), JSON.stringify(json, null, 2));

  const md: string[] = ["# Agent eval with the real LLM (remote)", "", `Generated ${json.generatedAt} against ${json.base}, engine ${engine}. Spent ₹${spent.toFixed(3)} of a ₹${budget} budget.${stopped ? ` **Stopped: ${stopped}.**` : ""}`, ""];
  md.push("| Split | Mode | Prompt | Model | Convs | Action acc | Lang acc | Guard viol. | Full pass | LLM calls (failed) | Tokens in/out | ₹ | p50 / p95 ms per turn |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of runs) {
    const x = r.report;
    md.push(`| ${r.split} | ${r.mode} | ${r.variant} | ${r.model} | ${x.total} | ${pct(x.actionAccuracy)} | ${pct(x.languageAccuracy)} | ${x.guardViolations} | ${pct(x.passRate)} | ${x.llm.calls} (${x.llm.failures}) | ${x.llm.estInputTokens}/${x.llm.estOutputTokens} | ${x.llm.estCostInr.toFixed(3)} | ${x.llm.latencyP50Ms ?? "–"} / ${x.llm.latencyP95Ms ?? "–"} |`);
  }
  for (const r of runs) {
    const x = r.report;
    md.push("", `## ${r.split} · ${r.mode} · ${r.variant}`, "", "| Action | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(x.byAction)) md.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    md.push("", "| Language | Total | Action OK | Full pass |", "|---|---|---|---|");
    for (const [k, b] of Object.entries(x.byLanguage)) md.push(`| ${k} | ${b.total} | ${b.actionOk} (${pct(b.actionOk / b.total)}) | ${b.pass} |`);
    const arb = Object.entries(x.arbitration).sort((a, b) => b[1] - a[1]);
    if (arb.length) md.push("", `Arbitration notes: ${arb.map(([k, v]) => `${k} ×${v}`).join(", ")}`);
    if (Object.keys(r.errors).length) md.push("", `Errors: ${Object.entries(r.errors).map(([k, v]) => `${k}: ${v}`).join("; ")}`);
    if (x.failures.length) {
      md.push("", `### Failures (${x.failures.length})`, "");
      for (const f of x.failures) {
        md.push(`#### ${f.id} (${f.action}, ${f.language})`, "", `- action: ${f.actionOk ? "ok" : f.actionReason}`, `- language: ${f.langOk === false ? f.langReason : "ok"}`, `- llm: ${f.llm.calls} calls, ${f.llm.failures} failed, latency ${f.llm.latenciesMs.join("/")} ms`, "", "```");
        for (const l of f.transcript) md.push(`${l.from === "bot" ? "BOT " : "CUST"}: ${l.text.replace(/\n/g, " / ")}`);
        md.push("```", "");
      }
    }
  }
  writeFileSync(path.join(outDir, "report-llm.md"), md.join("\n"));
  console.log(`\nwrote eval/report-llm.json and eval/report-llm.md (₹${spent.toFixed(3)} spent)${stopped ? ` STOPPED: ${stopped}` : ""}`);
  if (stopped) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
