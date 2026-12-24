import type { NextRequest } from "next/server";
import { brandConfigInput, listBrandConfigs, saveBrandConfig } from "@/lib/ops/brands";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

export async function GET() {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  try {
    return json({ brands: await listBrandConfigs() });
  } catch (e) {
    return serviceError(e);
  }
}

export async function POST(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const parsed = brandConfigInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", parsed.error.issues[0]?.message, { issues: parsed.error.issues });
  try {
    await saveBrandConfig(parsed.data, auth.user);
    return json({ ok: true, brand: parsed.data.brand });
  } catch (e) {
    return serviceError(e);
  }
}
