import { after, connection } from "next/server";
import { verifySignature } from "@/lib/crypto";
import { liveTmsKey, startConversation } from "@/lib/conversation/service";
import type { NdrEvent } from "@/lib/tms";

// TMS webhook for ndr.created. The URL we register carries a signature over the tenant id,
// so nobody else can inject NDRs. The webhook only speeds things up: polling stays the source
// of truth because the TMS drops webhook events.
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string }> }) {
  await connection();
  const { tenant } = await params;
  const sig = new URL(req.url).searchParams.get("sig") ?? "";
  if (!verifySignature(`webhook:${tenant}`, sig)) return Response.json({ error: "forbidden" }, { status: 403 });
  const apiKey = await liveTmsKey().catch(() => null);
  if (!apiKey) return Response.json({ error: "unconfigured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { event?: string; data?: NdrEvent } | NdrEvent | null;
  const ndr = (body && "data" in body ? body.data : body) as NdrEvent | null;
  if (!ndr?.awb || !ndr.ndr_id) return Response.json({ ok: true, ignored: true });
  // Acknowledge fast; start the conversation after the response (deduped by ndr_id in the service).
  after(() => startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "live", ndr }).catch(() => {}));
  return Response.json({ ok: true });
}
