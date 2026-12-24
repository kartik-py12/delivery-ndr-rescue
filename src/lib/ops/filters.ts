// Queue filters live in the URL so a desk agent can share or bookmark a view.
import { z } from "zod";

/** Saved views on the queue. Each is a server-side filter with its own count. */
export const QUEUE_VIEWS = ["all", "attention", "confirming", "resolved_today", "opted_out"] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];

const opt = z
  .string()
  .trim()
  .max(80)
  .optional()
  .transform((v) => (v ? v : undefined));

export const queueFilterSchema = z.object({
  status: opt,
  reason: opt,
  brand: opt,
  language: opt,
  outcome: opt,
  source: opt,
  q: opt,
  takeover: z.enum(["any", "mine", "taken", "bot"]).optional().catch(undefined),
  view: z.enum(QUEUE_VIEWS).optional().catch(undefined),
  cursor: opt,
  limit: z.coerce.number().int().min(1).max(200).optional().catch(undefined),
});

export type QueueFilters = Partial<z.infer<typeof queueFilterSchema>>;

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

export function parseQueueFilters(source: ParamSource): QueueFilters {
  const obj: Record<string, string | undefined> = {};
  if (source instanceof URLSearchParams) {
    source.forEach((v, k) => (obj[k] = v));
  } else {
    for (const [k, v] of Object.entries(source)) obj[k] = Array.isArray(v) ? v[0] : v;
  }
  const parsed = queueFilterSchema.safeParse(obj);
  return parsed.success ? parsed.data : {};
}

export function filtersToSearch(f: QueueFilters, omit: (keyof QueueFilters)[] = []): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || v === "" || omit.includes(k as keyof QueueFilters)) continue;
    if (k === "view" && v === "all") continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

export const RANGE_OPTIONS = [
  { value: "24h", label: "24 hours", hours: 24 },
  { value: "7d", label: "7 days", hours: 24 * 7 },
  { value: "30d", label: "30 days", hours: 24 * 30 },
  { value: "all", label: "All time", hours: null },
] as const;

export type RangeValue = (typeof RANGE_OPTIONS)[number]["value"];

export function resolveRange(value: string | null | undefined, now: Date = new Date()): { range: RangeValue; from: Date | null; to: Date } {
  const opt = RANGE_OPTIONS.find((o) => o.value === value) ?? RANGE_OPTIONS[3];
  return { range: opt.value, from: opt.hours === null ? null : new Date(now.getTime() - opt.hours * 3600_000), to: now };
}
