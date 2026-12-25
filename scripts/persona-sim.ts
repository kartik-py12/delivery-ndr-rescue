// npm run persona [-- --mode rules|llm_first|llm_eager|all] [--channel chat|voice|all] [--only ID[,ID]] [--out PATH_WITHOUT_EXT]
// Replays the persona scripts (src/lib/eval/persona-scripts.ts) through the real engine, offline, on
// chat and voice, and scores each conversation on what a real person would notice (persona.ts).
// Writes <out>.md (scorecard + failing transcripts) and <out>.json. Default out:
// /mnt/project-files/dellivery/persona-review when that folder exists, else eval/persona-review.
// It is a measurement: failures never change the exit code (the vitest guard is tests/persona.sim.test.ts).

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { causes, renderPersonaMarkdown, runPersonaSuite, type Channel, type SimMode } from "../src/lib/eval/persona";
import { PERSONA_SCRIPTS } from "../src/lib/eval/persona-scripts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const modeArg = arg("mode", "all");
  const channelArg = arg("channel", "all");
  const modes: SimMode[] = modeArg === "all" ? ["rules", "llm_first", "llm_eager"] : [modeArg as SimMode];
  const channels: Channel[] = channelArg === "all" ? ["chat", "voice"] : [channelArg as Channel];
  for (const m of modes) if (!["rules", "llm_first", "llm_eager"].includes(m)) throw new Error(`--mode must be rules|llm_first|llm_eager|all (got ${m})`);
  for (const c of channels) if (!["chat", "voice"].includes(c)) throw new Error(`--channel must be chat|voice|all (got ${c})`);
  const only = arg("only", "");
  const ids = only ? new Set(only.split(",")) : null;
  const scripts = PERSONA_SCRIPTS.filter((s) => !ids || ids.has(s.id));
  if (!scripts.length) throw new Error(`no script matches --only ${only}`);

  const results = await runPersonaSuite(scripts, { modes, channels });
  let commit: string | undefined;
  try {
    commit = execSync("git rev-parse --short HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    commit = undefined;
  }
  const generatedAt = new Date().toISOString();
  const shared = "/mnt/project-files/dellivery";
  const out = arg("out", existsSync(shared) ? path.join(shared, "persona-review") : path.join(root, "eval", "persona-review"));
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(`${out}.md`, renderPersonaMarkdown(results, { generatedAt, commit }));
  const pass = results.filter((r) => r.pass).length;
  writeFileSync(
    `${out}.json`,
    JSON.stringify(
      {
        generatedAt,
        commit,
        modes,
        channels,
        scripts: scripts.length,
        runs: results.length,
        pass,
        causes: causes(results).map(({ examples, ...c }) => ({ ...c, examples })),
        failing: results.filter((r) => !r.pass).map((r) => ({ id: r.id, channel: r.channel, mode: r.mode, score: r.score, outcome: r.outcome, goodEnd: r.goodEnd, failures: r.failures, warnings: r.warnings })),
        results,
      },
      null,
      2,
    ),
  );

  console.log(`persona review: ${pass}/${results.length} runs pass (${scripts.length} scripts x ${channels.join("+")} x ${modes.join("+")})`);
  for (const ch of channels)
    for (const m of modes) {
      const rs = results.filter((r) => r.channel === ch && r.mode === m);
      console.log(`  ${`${ch} ${m}`.padEnd(16)} ${rs.filter((r) => r.pass).length}/${rs.length} pass, avg score ${(rs.reduce((a, r) => a + r.score, 0) / Math.max(1, rs.length)).toFixed(0)}`);
    }
  console.log("findings (worst first):");
  for (const c of causes(results)) console.log(`  ${c.severity.padEnd(8)} ${c.check.padEnd(26)} ${String(c.scripts.length).padStart(2)} scripts ${String(c.runs).padStart(3)} runs  ${c.label}`);
  console.log(`wrote ${out}.md and ${out}.json`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
