import type { NextRequest } from "next/server";
import { z } from "zod";
import { metrics } from "@/lib/ops/metrics";
import { resolveRange } from "@/lib/ops/filters";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

const query = z.object({
  range: z.string().max(10).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  brand: z.string().max(80).optional(),
  source: z.enum(["live", "demo", "eval"]).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "invalid_query", parsed.error.issues[0]?.message);
  const q = parsed.data;
  const r = resolveRange(q.range);
  try {
    return json(
      await metrics({
        from: q.from ? new Date(q.from) : r.from,
        to: q.to ? new Date(q.to) : r.to,
        brand: q.brand || undefined,
        source: q.source,
      }),
    );
  } catch (e) {
    return serviceError(e);
  }
}
