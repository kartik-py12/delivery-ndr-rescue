// Brand template overrides (DIY rule `templateOverrides` in the brand config). A brand may replace
// the wording of some customer-facing templates per language. An override is only used when:
//  - its key is one of TEMPLATE_KEYS (wording that carries no legal disclosure: "are you a bot?"
//    answers are NOT overridable, so automation is never denied),
//  - it fills every placeholder it uses from the known set and keeps the ones the template needs
//    (a read-back must still read back the day and slot),
//  - the filled text passes the promise guard.
// Otherwise the vetted default is sent and a decision records why. The final text still goes
// through the guard in Turn.say like every other reply.

import type { BrandConfig, Lang, Tone } from "@/lib/brands/config";
import { findForbiddenPromises } from "./guard";
import { applyTone } from "./templates";

export const TEMPLATE_KEYS = {
  opening_not_reachable: [],
  opening_future: [],
  opening_address: [],
  opening_refused: [],
  opening_cod: [],
  confirm_reattempt: ["day", "slot"],
  confirm_prepaid: ["amount"],
  confirm_rto: [],
  done_reattempt: ["day", "slot"],
  done_address: [],
  done_prepaid: [],
  done_rto: [],
  opt_out_confirm: [],
  abuse_close: ["ops"],
  human_handoff: ["ops"],
  handoff_generic: ["ops"],
  no_reply_handoff: [],
  welcome: [],
} as const satisfies Record<string, readonly string[]>;

export type TemplateKey = keyof typeof TEMPLATE_KEYS;

export const OVERRIDE_PLACEHOLDERS = ["name", "brand", "item", "day", "slot", "amount", "ops", "link"] as const;
export type OverrideVars = Partial<Record<(typeof OVERRIDE_PLACEHOLDERS)[number], string>>;

export type OverrideResult = { text: string; used: boolean; rejected?: string };

export function applyOverride(cfg: Pick<BrandConfig, "templateOverrides"> & { tone?: Tone }, key: TemplateKey, lang: Lang, vars: OverrideVars, fallback: string): OverrideResult {
  const raw = cfg.templateOverrides?.[key]?.[lang];
  if (typeof raw !== "string" || !raw.trim()) return { text: fallback, used: false };
  const used = new Set<string>();
  let unknown = false;
  const filled = raw.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    const v = (vars as Record<string, string | undefined>)[name];
    if (!(OVERRIDE_PLACEHOLDERS as readonly string[]).includes(name) || v === undefined) {
      unknown = true;
      return "";
    }
    used.add(name);
    return v;
  });
  if (unknown) return { text: fallback, used: false, rejected: "unknown_placeholder" };
  const missing = (TEMPLATE_KEYS[key] as readonly string[]).filter((p) => !used.has(p));
  if (missing.length) return { text: fallback, used: false, rejected: `missing_${missing.join("_")}` };
  let text = filled.trim().slice(0, 1000);
  // A payment link is never dropped by an override that forgot it.
  if (vars.link && !used.has("link")) text = `${text}\n${vars.link}`;
  if (findForbiddenPromises(applyTone(text, cfg.tone ?? "friendly")).length) return { text: fallback, used: false, rejected: "promise_guard" };
  return { text, used: true };
}
