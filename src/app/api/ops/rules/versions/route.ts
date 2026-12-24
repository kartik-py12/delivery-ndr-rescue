import type { NextRequest } from "next/server";
import { listBrandVersions } from "@/lib/ops/brands";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

export async function GET(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const brand = request.nextUrl.searchParams.get("brand")?.trim();
  if (!brand || brand.length > 80) return jsonError(400, "invalid_query", "Pass ?brand=<name>.");
  try {
    return json({ versions: await listBrandVersions(brand) });
  } catch (e) {
    return serviceError(e);
  }
}
