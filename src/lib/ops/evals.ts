// The eval report is written by the agent harness; its shape may drift, so normalise defensively.
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface AccuracyRow {
  key: string;
  correct: number | null;
  total: number | null;
  accuracy: number | null; // 0..1
}

export interface EvalFailure {
  id: string;
  expected: string;
  got: string;
  language: string | null;
  note: string | null;
}

export interface EvalReport {
  generatedAt: string | null;
  overall: AccuracyRow | null;
  byAction: AccuracyRow[];
  byLanguage: AccuracyRow[];
  failures: EvalFailure[];
  extra: { key: string; value: string }[];
  path: string;
  modifiedAt: string;
}


function toAccuracy(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace("%", "")) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n)) return null;
  return n > 1 ? n / 100 : n;
}

function row(key: string, v: unknown): AccuracyRow {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const correct = Number(o.correct ?? o.passed ?? o.pass ?? o.ok ?? NaN);
    const total = Number(o.total ?? o.count ?? o.n ?? NaN);
    const acc = toAccuracy(o.accuracy ?? o.acc ?? o.score ?? o.rate) ?? (Number.isFinite(correct) && total > 0 ? correct / total : null);
    return { key, correct: Number.isFinite(correct) ? correct : null, total: Number.isFinite(total) ? total : null, accuracy: acc };
  }
  return { key, correct: null, total: null, accuracy: toAccuracy(v) };
}

function rows(v: unknown): AccuracyRow[] {
  if (Array.isArray(v)) {
    return v.map((item, i) => {
      const o = (item ?? {}) as Record<string, unknown>;
      return row(String(o.key ?? o.action ?? o.language ?? o.name ?? i), o);
    });
  }
  if (v && typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, val]) => row(k, val));
  return [];
}

const str = (v: unknown): string => (v === null || v === undefined ? "—" : typeof v === "string" ? v : JSON.stringify(v));

export function normaliseReport(raw: unknown, file: string, modifiedAt: string): EvalReport {
  const r = (raw ?? {}) as Record<string, unknown>;
  const overallRaw = r.overall ?? r.summary ?? r.total ?? (r.accuracy !== undefined ? { accuracy: r.accuracy, correct: r.correct, total: r.count } : null);
  const failuresRaw = Array.isArray(r.failures) ? r.failures : Array.isArray(r.errors) ? r.errors : [];
  const known = new Set(["overall", "summary", "total", "accuracy", "correct", "count", "by_action", "byAction", "per_action", "perAction", "actions", "by_language", "byLanguage", "per_language", "perLanguage", "languages", "failures", "errors", "generated_at", "generatedAt", "results", "cases"]);
  return {
    generatedAt: typeof (r.generated_at ?? r.generatedAt) === "string" ? String(r.generated_at ?? r.generatedAt) : null,
    overall: overallRaw ? row("overall", overallRaw) : null,
    byAction: rows(r.by_action ?? r.byAction ?? r.per_action ?? r.perAction ?? r.actions),
    byLanguage: rows(r.by_language ?? r.byLanguage ?? r.per_language ?? r.perLanguage ?? r.languages),
    failures: failuresRaw.slice(0, 200).map((f, i) => {
      const o = (f ?? {}) as Record<string, unknown>;
      return {
        id: String(o.conversation_id ?? o.id ?? o.case ?? i + 1),
        expected: str(o.expected ?? o.gold ?? o.want),
        got: str(o.got ?? o.actual ?? o.predicted ?? o.result),
        language: typeof o.language === "string" ? o.language : null,
        note: typeof (o.note ?? o.reason ?? o.message) === "string" ? String(o.note ?? o.reason ?? o.message) : null,
      };
    }),
    extra: Object.entries(r)
      .filter(([k, v]) => !known.has(k) && (typeof v === "number" || typeof v === "string" || typeof v === "boolean"))
      .slice(0, 12)
      .map(([key, v]) => ({ key, value: String(v) })),
    path: file,
    modifiedAt,
  };
}

async function tryRead(rel: string, read: () => Promise<[string, { mtime: Date }]>): Promise<EvalReport | null> {
  try {
    const [buf, st] = await read();
    return normaliseReport(JSON.parse(buf), rel, st.mtime.toISOString());
  } catch {
    return null;
  }
}

export async function readEvalReport(): Promise<EvalReport | null> {
  // Literal paths inline so the bundler traces (and deploys) exactly these files, not the whole project.
  return (
    (await tryRead("eval/report.json", () =>
      Promise.all([readFile(path.join(process.cwd(), "eval", "report.json"), "utf8"), stat(path.join(process.cwd(), "eval", "report.json"))]),
    )) ??
    (await tryRead("eval/reports/latest.json", () =>
      Promise.all([readFile(path.join(process.cwd(), "eval", "reports", "latest.json"), "utf8"), stat(path.join(process.cwd(), "eval", "reports", "latest.json"))]),
    ))
  );
}

// ------------------------------------------------------------------ split reports (eval/report.json)
// The harness writes { sample: Report, extra: Report } (dev set + hand-written held-out set), and an
// LLM-mode run may write eval/report-llm.json in the same shape. Every field is read defensively.

export interface SplitRow {
  key: string;
  total: number;
  actionOk: number | null;
  pass: number | null;
  accuracy: number | null; // action accuracy 0..1
}

export interface EvalSplit {
  key: string;
  title: string;
  role: "dev" | "held-out" | "other";
  total: number | null;
  actionAccuracy: number | null;
  languageAccuracy: number | null;
  passRate: number | null;
  guardViolations: number | null;
  byAction: SplitRow[];
  byLanguage: SplitRow[];
  llm: { model: string | null; fallbackCalls: number | null; turns: number | null; estCostInr: number | null; estCostInrIfEveryTurn: number | null; inputTokens: number | null; outputTokens: number | null; latencyMs: number | null; estimated: boolean };
  failures: EvalFailure[];
}

export interface EvalFile {
  path: string;
  modifiedAt: string;
  generatedAt: string | null;
  /** rules | hybrid | llm_first, from the report. */
  mode: string;
  /** "stub" = deterministic fake model used in CI, not a live LLM. */
  understander: string | null;
  variant: string | null;
  splits: EvalSplit[];
}

/** Human label for a run, honest about stubbed models. */
export function runLabel(f: Pick<EvalFile, "mode" | "understander" | "variant">): string {
  const mode = f.mode === "llm_first" ? "LLM first" : f.mode === "hybrid" ? "Hybrid" : f.mode === "rules" ? "Rules only" : f.mode;
  const model = f.understander && f.understander !== "none" ? (f.understander === "stub" ? " · stub model" : ` · ${f.understander}`) : "";
  const variant = f.variant && f.mode !== "rules" ? ` · ${f.variant} prompt` : "";
  return `${mode}${model}${variant}`;
}

const n = (v: unknown): number | null => {
  const x = typeof v === "string" ? Number(v.replace("%", "")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(x) ? x : null;
};

function splitRows(v: unknown): SplitRow[] {
  if (!v || typeof v !== "object") return [];
  const entries = Array.isArray(v) ? v.map((o, i) => [String((o as Record<string, unknown>)?.key ?? i), o] as const) : Object.entries(v as Record<string, unknown>);
  return entries.map(([key, raw]) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const total = n(o.total ?? o.count ?? o.n) ?? 0;
    const actionOk = n(o.actionOk ?? o.action_ok ?? o.correct ?? o.passed);
    const pass = n(o.pass ?? o.fullPass ?? o.full_pass);
    const acc = toAccuracy(o.accuracy ?? o.actionAccuracy) ?? (actionOk !== null && total > 0 ? actionOk / total : null);
    return { key, total, actionOk, pass, accuracy: acc };
  });
}

const SPLIT_ROLES: Record<string, { title: string; role: EvalSplit["role"] }> = {
  sample: { title: "Dev set · 300 labelled sample conversations", role: "dev" },
  dev: { title: "Dev set", role: "dev" },
  extra: { title: "Held-out · hand-written harder set", role: "held-out" },
  heldout: { title: "Held-out set", role: "held-out" },
  held_out: { title: "Held-out set", role: "held-out" },
  test: { title: "Held-out set", role: "held-out" },
};

// Top-level keys the harness keeps for older readers; they repeat the first split.
const LEGACY_KEYS = new Set(["overall", "summary", "byAction", "by_action", "byLanguage", "by_language", "failures", "mode", "variant", "split", "understander"]);

function splitMeta(key: string, o: Record<string, unknown>): { title: string; role: EvalSplit["role"] } {
  if (SPLIT_ROLES[key]) return SPLIT_ROLES[key];
  if (key.startsWith("extra:") || key.startsWith("heldout:") || key.startsWith("held-out:")) {
    const name = key.split(":").slice(1).join(":").replace(/[-_]/g, " ");
    return { title: `Held-out · ${name}`, role: "held-out" };
  }
  const split = typeof o.split === "string" ? o.split : "";
  if (/held|test/.test(split)) return { title: `Held-out · ${key}`, role: "held-out" };
  if (/dev|train/.test(split)) return { title: `Dev · ${key}`, role: "dev" };
  return { title: key.replace(/_/g, " "), role: "other" };
}

function toSplit(key: string, raw: unknown): EvalSplit | null {
  if (LEGACY_KEYS.has(key) || !raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.byAction === undefined && o.by_action === undefined && o.actionAccuracy === undefined) return null;
  const llm = (o.llm ?? {}) as Record<string, unknown>;
  const failuresRaw = Array.isArray(o.failures) ? o.failures : [];
  const meta = splitMeta(key, o);
  return {
    key,
    title: meta.title.replace("300", String(n(o.total) ?? 300)),
    role: meta.role,
    total: n(o.total),
    actionAccuracy: toAccuracy(o.actionAccuracy ?? o.action_accuracy ?? o.accuracy),
    languageAccuracy: toAccuracy(o.languageAccuracy ?? o.language_accuracy),
    passRate: toAccuracy(o.passRate ?? o.pass_rate),
    guardViolations: n(o.guardViolations ?? o.guard_violations),
    byAction: splitRows(o.byAction ?? o.by_action),
    byLanguage: splitRows(o.byLanguage ?? o.by_language),
    llm: {
      model: typeof llm.model === "string" ? llm.model : null,
      fallbackCalls: n(llm.fallbackCalls ?? llm.calls),
      turns: n(llm.turns),
      estCostInr: n(llm.estCostInr ?? llm.costInr),
      estCostInrIfEveryTurn: n(llm.estCostInrIfEveryTurn),
      inputTokens: n(llm.estInputTokens ?? llm.inputTokens),
      outputTokens: n(llm.estOutputTokens ?? llm.outputTokens),
      latencyMs: n(llm.latencyP50Ms ?? llm.p50LatencyMs ?? llm.latencyMs ?? llm.medianLatencyMs),
      estimated: llm.estimated === true,
    },
    failures: failuresRaw.slice(0, 200).map((f, i) => {
      const r = (f ?? {}) as Record<string, unknown>;
      return {
        id: String(r.id ?? r.conversation_id ?? i + 1),
        expected: str(r.expected ?? r.action ?? r.gold),
        got: str(r.got ?? r.actual ?? r.actionReason ?? r.predicted),
        language: typeof r.language === "string" ? r.language : null,
        note: [r.actionReason, r.langReason, r.guardOk === false ? "guard violation" : null].filter((x) => typeof x === "string" && x).join(" · ") || null,
      };
    }),
  };
}

/** Accepts { sample, extra, … } split files, a single report, or the older flat shape. */
export function parseEvalFile(raw: unknown, file: string, modifiedAt: string): EvalFile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  let splits = Object.entries(r)
    .map(([k, v]) => toSplit(k, v))
    .filter((x): x is EvalSplit => !!x);
  if (!splits.length) {
    // A single new-style report has actionAccuracy at the top; anything else goes to the old normaliser.
    const single = r.actionAccuracy !== undefined ? toSplit("report", r) : null;
    if (single) splits = [single];
    else {
      // Older flat report: reuse the tolerant normaliser.
      const old = normaliseReport(raw, file, modifiedAt);
      if (old.overall || old.byAction.length) {
        const conv = (rows: AccuracyRow[]): SplitRow[] => rows.map((x) => ({ key: x.key, total: x.total ?? 0, actionOk: x.correct, pass: x.correct, accuracy: x.accuracy }));
        splits = [
          {
            key: "report",
            title: "Eval report",
            role: "other",
            total: old.overall?.total ?? null,
            actionAccuracy: old.overall?.accuracy ?? null,
            languageAccuracy: null,
            passRate: old.overall?.accuracy ?? null,
            guardViolations: null,
            byAction: conv(old.byAction),
            byLanguage: conv(old.byLanguage),
            llm: { model: null, fallbackCalls: null, turns: null, estCostInr: null, estCostInrIfEveryTurn: null, inputTokens: null, outputTokens: null, latencyMs: null, estimated: false },
            failures: old.failures,
          },
        ];
      }
    }
  }
  const first = splits[0] ? (r[splits[0].key] as Record<string, unknown> | undefined) : undefined;
  const gen = (first?.generatedAt ?? r.generatedAt ?? r.generated_at) as unknown;
  const pickStr = (k: string) => (typeof first?.[k] === "string" ? (first[k] as string) : typeof r[k] === "string" ? (r[k] as string) : null);
  return {
    path: file,
    modifiedAt,
    mode: pickStr("mode") ?? "rules",
    understander: pickStr("understander"),
    variant: pickStr("variant"),
    // The harness pins its clock to the epoch for determinism; that date means "not recorded".
    generatedAt: typeof gen === "string" && !gen.startsWith("1970") ? gen : null,
    splits,
  };
}

async function readSplitFile(rel: string, read: () => Promise<[string, { mtime: Date }]>): Promise<EvalFile | null> {
  try {
    const [buf, st] = await read();
    return parseEvalFile(JSON.parse(buf), rel, st.mtime.toISOString());
  } catch {
    return null;
  }
}

/**
 * The main report (eval/report.json) plus every comparison run the harness wrote next to it
 * (eval/report-<mode>-<model>-<variant>-<split>.json, or eval/report-llm.json).
 */
export async function readEvalFiles(): Promise<{ main: EvalFile | null; runs: EvalFile[] }> {
  const dir = path.join(process.cwd(), "eval");
  const main = await readSplitFile("eval/report.json", () => Promise.all([readFile(path.join(dir, "report.json"), "utf8"), stat(path.join(dir, "report.json"))]));
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((f) => /^report-.+\.json$/.test(f)).sort();
  } catch {
    names = [];
  }
  const runs = (
    await Promise.all(names.slice(0, 8).map((f) => readSplitFile(`eval/${f}`, () => Promise.all([readFile(path.join(dir, f), "utf8"), stat(path.join(dir, f))]))))
  ).filter((x): x is EvalFile => !!x && x.splits.length > 0);
  return { main, runs };
}
