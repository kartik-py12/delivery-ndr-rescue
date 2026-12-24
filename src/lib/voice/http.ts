import { ServiceError } from "@/lib/conversation/service";
import { VoiceError } from "./session";

const NO_STORE = { "cache-control": "no-store" };

export function voiceJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

export function voiceErrorResponse(e: unknown): Response {
  if (e instanceof VoiceError || e instanceof ServiceError) return voiceJson({ error: e.code, message: e.message }, e.status);
  console.error("[voice] unexpected error", e instanceof Error ? e.message : e);
  return voiceJson({ error: "internal_error" }, 500);
}
