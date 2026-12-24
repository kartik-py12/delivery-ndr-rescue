import { connection, type NextRequest } from "next/server";
import { z } from "zod";
import { findPlaces, lookupPincode, suggestPincodes } from "@/lib/geo";
import { json, jsonError, opsUserOr401 } from "@/lib/ops/http";

// Pincode/place lookup for the ops console and debugging.
//   GET /api/geo?q=main Kapoorthula mein rehta hoon&city=Jalandhar   -> suggestion + matching places
//   GET /api/geo?q=144601                                              -> reverse lookup
// Ops session required. The query may be a customer's message, so it is never logged.
const query = z.object({
  q: z.string().trim().min(1).max(300),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

export async function GET(request: NextRequest) {
  await connection();
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "invalid_query", parsed.error.issues[0]?.message);
  const { q, city, state, limit } = parsed.data;
  const ctx = { city: city || undefined, state: state || undefined };

  const t0 = performance.now();
  if (/^\d{6}$/.test(q)) {
    const pincode = lookupPincode(q);
    return json({ query: q, pincode, ms: Math.round(performance.now() - t0) }, { status: pincode ? 200 : 404 });
  }
  const suggestion = suggestPincodes(q, ctx);
  const places = findPlaces(suggestion?.place ?? q, { ...ctx, limit: limit ?? 8 });
  return json({ query: q, context: ctx, suggestion, places, ms: Math.round(performance.now() - t0) });
}
