// One readable line per eval conversation, for `summary=1` responses opened in a browser.
import type { ConvResult } from "./runner";

/** "PASS kc_en_ja_alles_gut [no_write/en] 10 calls ₹0.312" or "FAIL ... : why". */
export function summaryLine(r: ConvResult): string {
  const head = `${r.pass ? "PASS" : "FAIL"} ${r.id} [${r.action}/${r.language}] ${r.llm.calls} calls ₹${r.llm.costInr.toFixed(3)}`;
  if (r.pass) return r.violations?.length ? `${head} (noted: ${r.violations.join("; ").slice(0, 160)})` : head;
  return `${head}: ${[r.actionReason, r.langOk === false ? r.langReason : "", r.guardOk ? "" : "promise in a reply"].filter(Boolean).join(" | ").slice(0, 260)}`;
}
