"use client";

import { useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Lock, RotateCcw } from "lucide-react";
import type { Lang, Tone } from "@/lib/brands/config";
import { LANGUAGE_NAMES, detectScript } from "@/lib/ops/format";
import { LANGS, PLACEHOLDERS, PLACEHOLDER_HELP, overrideIssues, renderTemplate, type FieldErrors, type Placeholder } from "@/lib/ops/rules";
import type { TemplateEntry } from "@/lib/ops/templates-catalog";
import { Button, Card, CardHeader } from "@/components/ui/primitives";

type Overrides = Record<string, Partial<Record<Lang, string>>>;

export function TemplateEditor({
  catalog,
  locked,
  tone,
  languages,
  overrides,
  onChange,
  samples,
  brandName,
  opsContact,
  errors,
}: {
  catalog: TemplateEntry[];
  locked: { key: string; label: string; reason: string }[];
  tone: Tone;
  languages: Lang[];
  overrides: Overrides;
  onChange: (o: Overrides) => void;
  samples: Record<string, Record<Placeholder, string>>;
  brandName: string;
  opsContact: string;
  errors: FieldErrors;
}) {
  const [key, setKey] = useState(catalog[0]?.key ?? "");
  const [lang, setLang] = useState<Lang>(languages[0] ?? "en");
  const area = useRef<HTMLTextAreaElement>(null);
  const entry = catalog.find((t) => t.key === key) ?? catalog[0];
  const def = entry?.defaults[tone][lang] ?? "";
  const override = overrides[key]?.[lang];
  const value = override ?? def;
  const issues = useMemo(() => (override !== undefined ? overrideIssues(override, entry?.required ?? []) : []), [override, entry]);
  const serverIssue = errors[`templateOverrides.${key}.${lang}`];
  const vars = { ...samples[lang], brand: brandName || "Brand", ops: opsContact || "support" } as Record<Placeholder, string>;
  const preview = renderTemplate(value, vars);
  const groups = useMemo(() => [...new Set(catalog.map((t) => t.group))], [catalog]);

  function setText(text: string) {
    const next: Overrides = structuredClone(overrides);
    const perLang = { ...(next[key] ?? {}) };
    // Matching the default again means "no override", so history stays clean.
    if (text === def) delete perLang[lang];
    else perLang[lang] = text;
    if (Object.keys(perLang).length) next[key] = perLang;
    else delete next[key];
    onChange(next);
  }

  function insert(p: Placeholder) {
    const el = area.current;
    const token = `{${p}}`;
    if (!el) return setText(value + token);
    const s = el.selectionStart ?? value.length;
    const e = el.selectionEnd ?? value.length;
    setText(value.slice(0, s) + token + value.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + token.length, s + token.length);
    });
  }

  if (!entry) return null;
  const allIssues = serverIssue && !issues.includes(serverIssue) ? [...issues, serverIssue] : issues;

  return (
    <Card>
      <CardHeader
        title="Message templates"
        description="Reword any reply per language. Placeholders keep the details the customer must see read back, and every override passes the same promise guard as the agent."
      />
      <div className="grid border-t border-line md:grid-cols-[220px_minmax(0,1fr)]">
        <div className="scrollbar-thin max-h-[520px] overflow-y-auto border-b border-line p-2 md:border-r md:border-b-0">
          {groups.map((g) => (
            <div key={g} className="mb-2">
              <p className="px-2 pt-1 pb-1 text-[11px] font-medium text-ink-3">{g}</p>
              <ul>
                {catalog
                  .filter((t) => t.group === g)
                  .map((t) => {
                    const edited = Object.keys(overrides[t.key] ?? {});
                    const bad = LANGS.some((l) => overrides[t.key]?.[l] !== undefined && overrideIssues(overrides[t.key]![l]!, t.required).length > 0);
                    return (
                      <li key={t.key}>
                        <button
                          type="button"
                          onClick={() => setKey(t.key)}
                          aria-current={t.key === key ? "true" : undefined}
                          className={clsx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px]", t.key === key ? "bg-subtle font-medium text-ink" : "text-ink-2 hover:bg-subtle/70")}
                        >
                          <span className="min-w-0 flex-1 truncate">{t.label.replace(/^[^·]+· /, "")}</span>
                          {bad ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-bad" aria-label="has a problem" />
                          ) : edited.length ? (
                            <span className="shrink-0 font-mono text-[10px] text-accent-text" aria-label={`edited in ${edited.length} language${edited.length === 1 ? "" : "s"}`}>
                              {edited.length}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
          {locked.map((l) => (
            <p key={l.key} className="flex items-start gap-1.5 px-2 pt-1 text-[11.5px] text-ink-3" title={l.reason}>
              <Lock className="mt-0.5 size-3 shrink-0" aria-hidden /> {l.label.replace(/^[^·]+· /, "")} · locked
            </p>
          ))}
        </div>

        <div className="min-w-0 space-y-3 p-4">
          <div>
            <p className="text-[13px] font-semibold text-ink">{entry.label}</p>
            <p className="text-xs text-ink-3">{entry.description}</p>
          </div>
          <div role="tablist" aria-label="Template language" className="flex flex-wrap gap-1">
            {LANGS.map((l) => {
              const enabled = languages.includes(l);
              const edited = overrides[key]?.[l] !== undefined;
              return (
                <button
                  key={l}
                  type="button"
                  role="tab"
                  aria-selected={lang === l}
                  onClick={() => setLang(l)}
                  className={clsx(
                    "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium",
                    lang === l ? "bg-ink text-canvas" : "text-ink-2 hover:bg-subtle",
                    !enabled && lang !== l && "opacity-60",
                  )}
                  title={enabled ? undefined : "This brand doesn't reply in this language"}
                >
                  {LANGUAGE_NAMES[l]}
                  {edited && <span className={clsx("size-1.5 rounded-full", lang === l ? "bg-canvas" : "bg-accent")} aria-label="edited" />}
                </button>
              );
            })}
          </div>
          {!languages.includes(lang) && <p className="text-[11.5px] text-ink-3">This brand doesn&apos;t reply in {LANGUAGE_NAMES[lang]}; overrides here take effect if you enable it.</p>}

          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="tpl-text" className="text-[12px] font-medium text-ink-2">
                  {override !== undefined ? "Your wording" : "Default wording"}
                </label>
                {override !== undefined && (
                  <Button variant="ghost" size="xs" onClick={() => setText(def)}>
                    <RotateCcw className="size-3" aria-hidden /> Reset to default
                  </Button>
                )}
              </div>
              <textarea
                id="tpl-text"
                ref={area}
                value={value}
                onChange={(e) => setText(e.target.value)}
                rows={8}
                aria-invalid={allIssues.length > 0}
                aria-describedby="tpl-issues"
                className={clsx(
                  "block w-full resize-y rounded-md border bg-surface px-3 py-2 text-[13px] leading-relaxed text-ink outline-none focus:ring-2",
                  detectScript(value) !== "latin" && "indic",
                  allIssues.length ? "border-bad-line focus:ring-bad/20" : "border-line-strong focus:border-accent focus:ring-accent/15",
                )}
              />
              <div id="tpl-issues">
                {allIssues.map((i) => (
                  <p key={i} role="alert" className="mt-1.5 text-xs text-bad-text">
                    {i}
                  </p>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {PLACEHOLDERS.map((p) => {
                  const req = entry.required.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => insert(p)}
                      title={`${PLACEHOLDER_HELP[p]}${req ? " · required here" : ""}`}
                      className={clsx("rounded border px-1.5 py-0.5 font-mono text-[11px]", req ? "border-accent-line bg-accent-soft text-accent-text" : "border-line text-ink-3 hover:text-ink")}
                    >
                      {`{${p}}`}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-ink-3">Highlighted placeholders are required for this message. Click one to insert it.</p>
            </div>

            <div>
              <p className="mb-1.5 text-[12px] font-medium text-ink-2">Live preview</p>
              {/* Always-light chat preview, as the customer sees it. */}
              <div className="wa-wallpaper rounded-md p-3">
                <div className="relative max-w-[92%] rounded-lg rounded-tl-none bg-white px-2.5 py-1.5 text-[13.5px] text-zinc-900 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)]">
                  <p className={clsx("font-chat break-words whitespace-pre-wrap", detectScript(preview) !== "latin" && "indic")}>{preview}</p>
                  <p className="mt-0.5 text-right text-[10px] text-zinc-500">10:42</p>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-ink-3">
                Sample data: {vars.name}, {vars.item}, ₹{vars.amount}, {vars.day}. {tone === "formal" ? "Formal tone removes emoji." : ""}
              </p>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
