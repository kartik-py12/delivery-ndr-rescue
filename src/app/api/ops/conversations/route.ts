import type { NextRequest } from "next/server";
import { parseQueueFilters } from "@/lib/ops/filters";
import { listConversations } from "@/lib/ops/queries";
import { json, opsUserOr401, serviceError } from "@/lib/ops/http";

export async function GET(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  try {
    const filters = parseQueueFilters(request.nextUrl.searchParams);
    return json(await listConversations(filters, auth.user));
  } catch (e) {
    return serviceError(e);
  }
}
