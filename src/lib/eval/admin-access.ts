// Who may run the admin eval / sim endpoints, and on whose budget.
//   POST: Authorization: Bearer <CRON_SECRET> only (scripts/eval-remote.ts).
//   GET:  ?secret=<CRON_SECRET>, or the ops console session cookie (a signed-in browser). Session
//         runs spend from the daily ₹ budget (ops-budget.ts); secret runs don't.
import { getSession } from "@/lib/auth";
import { bearerMatches } from "./auth";
import { istDay, openOpsBudget, opsDailyBudgetInr, pgBudgetStore, settleOpsBudget, type BudgetStore, type RunBudget } from "./ops-budget";

export type AdminCaller = { kind: "secret" } | { kind: "ops"; user: string };

export function noStore(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function callerFromBearer(request: Request): AdminCaller | Response {
  const secret = process.env.CRON_SECRET;
  if (!secret) return noStore({ error: "not_found" }, 404);
  if (!bearerMatches(request.headers.get("authorization"), secret)) return noStore({ error: "unauthorized", message: "Send Authorization: Bearer <CRON_SECRET>." }, 401);
  return { kind: "secret" };
}

export async function callerForGet(request: Request): Promise<AdminCaller | Response> {
  const secret = process.env.CRON_SECRET;
  const given = new URL(request.url).searchParams.get("secret");
  if (given !== null) {
    if (secret && bearerMatches(`Bearer ${given}`, secret)) return { kind: "secret" };
    return noStore({ error: "unauthorized" }, 401);
  }
  let session: Awaited<ReturnType<typeof getSession>> = null;
  try {
    session = await getSession();
  } catch {
    session = null;
  }
  if (session) return { kind: "ops", user: session.user };
  if (!secret) return noStore({ error: "not_found" }, 404);
  return noStore({ error: "unauthorized", message: "Sign in to the ops console first, or pass ?secret=<CRON_SECRET>." }, 401);
}

/** Live cost of one run in ₹: every model call adds its cost as it happens. */
export interface CostMeter {
  spentInr: number;
}

/**
 * Runs `fn` on the caller's budget: a session run reserves its share first (refused with a JSON
 * error once today's budget is spent) and settles the metered cost after, also when `fn` throws; a
 * secret run is not counted. `fn` gets the run's ₹ allowance (null = no cap) and the meter to add to.
 */
export async function withCallerBudget(
  caller: AdminCaller,
  needsModel: boolean,
  fn: (allowanceInr: number | null, meter: CostMeter) => Promise<Record<string, unknown>>,
  opts: { store?: BudgetStore; now?: Date } = {},
): Promise<Response> {
  const meter: CostMeter = { spentInr: 0 };
  if (caller.kind === "secret" || !needsModel) {
    const data = await fn(null, meter);
    return noStore(caller.kind === "ops" ? { ...data, triggered_by: caller.user } : data);
  }
  const store = opts.store ?? pgBudgetStore();
  const opened = await openOpsBudget(store, { day: istDay(opts.now ?? new Date()), cap: opsDailyBudgetInr() });
  if (!opened.ok) return noStore(opened.body, opened.status);
  const b: RunBudget = opened.budget;
  try {
    const data = await fn(b.allowanceInr, meter);
    const budget = await settleOpsBudget(store, b, meter.spentInr);
    return noStore({ ...data, triggered_by: caller.user, budget: { ...budget, run_allowance_inr: b.allowanceInr, run_cost_inr: Math.round(meter.spentInr * 10_000) / 10_000 } });
  } catch (e) {
    await settleOpsBudget(store, b, meter.spentInr).catch(() => {});
    return noStore({ error: "run_failed", message: e instanceof Error ? e.message.slice(0, 200) : "error" }, 500);
  }
}
