import { createHash } from "node:crypto";
import type { WriteAction } from "./types";

// Free-text fields that must not change the key. The sandbox's Idempotency-Key is global per
// tenant, so the key has to encode (tenant, awb, action, meaning of the payload). A reworded
// courier note or RTO reason is the same business action and must collapse onto the same key,
// otherwise a retry with a rephrased note would be a second reschedule.
const FREE_TEXT_FIELDS: Record<WriteAction["kind"], string[]> = {
  reattempt: ["note"],
  address: [],
  payment_mode: [],
  rto: ["reason"],
  opt_out: [],
};

/** JSON with object keys sorted at every level; null/undefined members are dropped. */
export function canonicalJSON(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const parts = Object.keys(obj)
      .filter((k) => obj[k] !== undefined && obj[k] !== null)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJSON(obj[k])}`);
    return `{${parts.join(",")}}`;
  }
  if (typeof value === "string") return JSON.stringify(value.trim());
  return JSON.stringify(value);
}

/** The part of a write's payload that defines what the write does. */
export function keyPayload(action: WriteAction): Record<string, unknown> {
  const skip = new Set(FREE_TEXT_FIELDS[action.kind]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(action.payload as Record<string, unknown>)) {
    if (!skip.has(k)) out[k] = v;
  }
  // "landmark omitted" and "landmark: ''" both end up as null in the TMS.
  if (action.kind === "address" && !out.landmark) delete out.landmark;
  return out;
}

export function idempotencyKey(tenantId: string, awb: string, action: WriteAction): string {
  const material = `${tenantId}|${awb}|${action.kind}|${canonicalJSON(keyPayload(action))}`;
  return "ndr-" + createHash("sha256").update(material).digest("hex").slice(0, 40);
}

/** Tenant id derived from an API key when none is given: never the key itself. */
export function tenantIdFromKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 24);
}
