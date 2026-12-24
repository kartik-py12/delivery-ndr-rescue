import { ServiceError } from "@/lib/conversation/service";

/** Maps service errors to JSON responses; anything unexpected is a 500 without internals. */
export function errorResponse(e: unknown): Response {
  if (e instanceof ServiceError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
  console.error("[api] unexpected error", e instanceof Error ? e.message : e);
  return Response.json({ error: "internal_error" }, { status: 500 });
}

export function evalHooksEnabled(): boolean {
  return process.env.ENABLE_EVAL_HOOKS === "true";
}
