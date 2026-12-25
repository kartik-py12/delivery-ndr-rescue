// A generic, one-shot Sarvam chat call for eval tooling (the LLM persona simulator's customer).
// Same transport as llm.ts / compose.ts: SARVAM_URL, reasoning off, optional strict JSON schema,
// usage reported as LlmUsage so the caller can count ₹. Returns the raw content, or null on any
// failure (timeout, HTTP error, empty answer). One quick retry on a rate limit inside the budget.
import { DEFAULT_LLM_MODEL, llmCostInr, SARVAM_URL, type ChatMessage, type LlmUsage } from "@/lib/agent/llm";

export interface ChatRequest {
  messages: ChatMessage[];
  /** Strict JSON schema for the answer (response_format json_schema). */
  schema?: { name: string; schema: Record<string, unknown> };
  maxTokens?: number;
  temperature?: number;
}

export interface ChatOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  /** Whole call, retry included (default 6000 ms). */
  timeoutMs?: number;
}

export type ChatFn = (req: ChatRequest) => Promise<string | null>;

export function createSarvamChat(opts: ChatOptions): ChatFn {
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_LLM_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 6000;
  return async (req) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = performance.now();
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await doFetch(SARVAM_URL, {
          method: "POST",
          headers: { "content-type": "application/json", "api-subscription-key": opts.apiKey },
          body: JSON.stringify({
            model,
            messages: req.messages,
            temperature: req.temperature ?? 0.7,
            max_tokens: req.maxTokens ?? 200,
            reasoning_effort: "none",
            ...(req.schema ? { response_format: { type: "json_schema", json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } } } : {}),
          }),
          signal: controller.signal,
        });
        if (res.status === 429 && attempt === 1 && performance.now() - started < timeoutMs - 2000) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        if (!res.ok) return null;
        const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
        const inputTokens = body.usage?.prompt_tokens ?? 0;
        const outputTokens = body.usage?.completion_tokens ?? 0;
        opts.onUsage?.({ model, inputTokens, outputTokens, costInr: llmCostInr(model, inputTokens, outputTokens), latencyMs: Math.round(performance.now() - started) });
        const content = body.choices?.[0]?.message?.content;
        return content && content.trim() ? content : null;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}
