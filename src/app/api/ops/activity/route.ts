import { after as afterResponse, type NextRequest } from "next/server";
import { maybeAutoTick } from "@/lib/conversation/autotick";
import { listRecentEvents } from "@/lib/ops/queries";
import { json, opsUserOr401, serviceError } from "@/lib/ops/http";

/** Live activity feed. ?after=<event id> returns only newer events, so polling stays cheap. */
export async function GET(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  // An open console keeps reminders and polling moving even without the external nudge.
  afterResponse(() => maybeAutoTick());
  const after = Math.max(0, Number(request.nextUrl.searchParams.get("after") ?? 0) || 0);
  const limit = Math.min(60, Math.max(1, Number(request.nextUrl.searchParams.get("limit") ?? 30) || 30));
  try {
    return json({ items: await listRecentEvents({ afterId: after, limit }), generatedAt: new Date().toISOString() });
  } catch (e) {
    return serviceError(e);
  }
}
