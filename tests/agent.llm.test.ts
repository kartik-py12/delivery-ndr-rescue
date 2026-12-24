import { describe, expect, it } from "vitest";
import { createSarvamUnderstander, llmCostInr, SARVAM_URL, type LlmUsage } from "@/lib/agent/llm";
import type { LlmUnderstandInput } from "@/lib/agent/types";

const INPUT: LlmUnderstandInput = { reason: "CUSTOMER_NOT_REACHABLE", phase: "collecting", openQuestion: "slot", lang: "hinglish", maskedText: "<NAME_1> bolu, kal shaam ko bhejna" };

function okResponse(content: unknown, usage = { prompt_tokens: 300, completion_tokens: 30 }) {
  return new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage }), { status: 200 });
}

const GOOD = { intent: "provide_slot", day_offset: 1, weekday: null, slot: "evening", wants_prepaid: false, language: "hinglish" };

describe("createSarvamUnderstander (fake fetch, no network)", () => {
  it("sends the documented request shape and parses the structured answer", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const usages: LlmUsage[] = [];
    let t = 0;
    const understand = createSarvamUnderstander({
      apiKey: "test-key",
      model: "deepseekv4.1-flash-1214",
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return okResponse(GOOD);
      }) as unknown as typeof fetch,
      onUsage: (u) => usages.push(u),
      clock: () => (t += 100),
    });
    const out = await understand(INPUT);
    expect(out).toEqual({ intent: "provide_slot", dayOffset: 1, weekday: null, slot: "evening", wantsPrepaid: false, language: "hinglish" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SARVAM_URL);
    expect((calls[0].init.headers as Record<string, string>)["api-subscription-key"]).toBe("test-key");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ model: "deepseekv4.1-flash-1214", temperature: 0, max_tokens: 300, reasoning_effort: "none" });
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(JSON.stringify(body.messages)).toContain("<NAME_1>");
    expect(usages[0]).toMatchObject({ model: "deepseekv4.1-flash-1214", inputTokens: 300, outputTokens: 30, latencyMs: 100 });
    expect(usages[0].costInr).toBeCloseTo((300 * 14 + 30 * 55) / 1e6, 10);
  });

  it("retries once, then returns null (the rules' answer stands)", async () => {
    let n = 0;
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => { n++; return new Response("oops", { status: 500 }); }) as unknown as typeof fetch });
    expect(await understand(INPUT)).toBeNull();
    expect(n).toBe(2);
  });

  it("recovers on the retry", async () => {
    let n = 0;
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => (++n === 1 ? new Response("", { status: 503 }) : okResponse(GOOD))) as unknown as typeof fetch });
    expect((await understand(INPUT))?.intent).toBe("provide_slot");
  });

  it("rejects answers outside the schema", async () => {
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => okResponse({ ...GOOD, intent: "write_a_poem" })) as unknown as typeof fetch });
    expect(await understand(INPUT)).toBeNull();
  });

  it("accepts JSON wrapped in a code fence", async () => {
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => okResponse("```json\n" + JSON.stringify(GOOD) + "\n```")) as unknown as typeof fetch });
    expect((await understand(INPUT))?.slot).toBe("evening");
  });

  it("times out and gives up", async () => {
    const hang = ((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: hang, timeoutMs: 5 });
    expect(await understand(INPUT)).toBeNull();
  });

  it("prices models from the INR table", () => {
    expect(llmCostInr("sarvam-105b", 1_000_000, 1_000_000)).toBe(35);
    expect(llmCostInr("deepseekv4.1-flash-1017", 1_000_000, 0)).toBe(14);
  });
});
