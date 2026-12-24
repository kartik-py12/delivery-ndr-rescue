import type { NextRequest } from "next/server";
import { z } from "zod";
import { listBrandConfigs, saveBrandRules } from "@/lib/ops/brands";
import { fieldErrors } from "@/lib/ops/rules";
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

const body = z.object({ config: z.unknown(), note: z.string().max(200).optional() });

/** Saves a brand profile as a new version. Validation errors come back per field for inline display. */
export async function POST(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", "Send { config, note }.");
  try {
    const res = await saveBrandRules(parsed.data.config, auth.user, parsed.data.note ?? null);
    if (!res.ok) return jsonError(422, "invalid_rules", res.issues[0]?.message ?? "Some fields need attention.", { fields: fieldErrors(res.issues) });
    return json({ ok: true, version: res.version, config: res.config });
  } catch (e) {
    return serviceError(e);
  }
}
