import type { NextRequest } from "next/server";
import { z } from "zod";
import { restoreBrandVersion } from "@/lib/ops/brands";
import { fieldErrors } from "@/lib/ops/rules";
import { json, jsonError, opsUserOr401, serviceError } from "@/lib/ops/http";

const body = z.object({ brand: z.string().trim().min(1).max(80), version: z.number().int().min(1) });

export async function POST(request: NextRequest) {
  const auth = await opsUserOr401();
  if ("response" in auth) return auth.response;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid_body", "Send { brand, version }.");
  try {
    const res = await restoreBrandVersion(parsed.data.brand, parsed.data.version, auth.user);
    if ("notFound" in res) return jsonError(404, "not_found", `No version ${parsed.data.version} for ${parsed.data.brand}.`);
    if (!res.ok) {
      return jsonError(422, "invalid_rules", `v${parsed.data.version} no longer passes today's guardrails: ${res.issues[0]?.message ?? "invalid"}`, { fields: fieldErrors(res.issues) });
    }
    return json({ ok: true, version: res.version, config: res.config });
  } catch (e) {
    return serviceError(e);
  }
}
