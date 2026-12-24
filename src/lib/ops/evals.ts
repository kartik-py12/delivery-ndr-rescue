// The eval report is written by the agent harness; its shape may drift, so normalise defensively.
import { readFile, stat } from "node:fs/promises";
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
