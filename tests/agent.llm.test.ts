import { describe, expect, it } from "vitest";
import { buildUnderstandMessages, createSarvamUnderstander, EMPTY_RAW, llmCostInr, rawParse, SARVAM_URL, selectSkills, type LlmAttempt, type LlmUsage } from "@/lib/agent/llm";
import type { LlmUnderstandInput } from "@/lib/agent/types";

const INPUT: LlmUnderstandInput = { reason: "CUSTOMER_NOT_REACHABLE", phase: "collecting", openQuestion: "slot", lang: "hinglish", maskedText: "<NAME_1> bolu, kal shaam ko bhejna" };

function okResponse(content: unknown, usage = { prompt_tokens: 300, completion_tokens: 30 }) {
  return new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage }), { status: 200 });
}

const GOOD = rawParse({ intents: ["provide_slot"], day: { offset: 1, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "evening", language: "hinglish", confidence: 0.9 });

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
    expect(out).toMatchObject({ intent: "provide_slot", intents: ["provide_slot"], dayOffset: 1, weekday: null, slot: "evening", wantsPrepaid: false, language: "hinglish", confirmation: "none", address: null });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SARVAM_URL);
    expect((calls[0].init.headers as Record<string, string>)["api-subscription-key"]).toBe("test-key");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ model: "deepseekv4.1-flash-1214", temperature: 0, reasoning_effort: "none" });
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

  it("waits out a rate limit (Retry-After) inside the budget instead of retrying at once", async () => {
    let n = 0;
    let now = 0;
    const waits: number[] = [];
    const understand = createSarvamUnderstander({
      apiKey: "k",
      timeoutMs: 6000,
      clock: () => now,
      sleep: async (ms) => { waits.push(ms); now += ms; },
      fetchImpl: (async () => (++n === 1 ? new Response("", { status: 429, headers: { "retry-after": "1" } }) : okResponse(GOOD))) as unknown as typeof fetch,
    });
    expect((await understand(INPUT))?.intent).toBe("provide_slot");
    expect(waits).toEqual([1000]);
    expect(n).toBe(2);
  });

  it("never waits past the budget on a rate limit; the rules' answer stands", async () => {
    let n = 0;
    let now = 0;
    const waits: number[] = [];
    const understand = createSarvamUnderstander({
      apiKey: "k",
      timeoutMs: 6000,
      clock: () => now,
      sleep: async (ms) => { waits.push(ms); now += ms; },
      fetchImpl: (async () => { n++; return new Response("", { status: 429, headers: { "retry-after": "30" } }); }) as unknown as typeof fetch,
    });
    expect(await understand(INPUT)).toBeNull();
    expect(waits.every((w) => w <= 6000 - 1500)).toBe(true);
    expect(now).toBeLessThanOrEqual(6000);
  });

  it("recovers on the retry", async () => {
    let n = 0;
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => (++n === 1 ? new Response("", { status: 503 }) : okResponse(GOOD))) as unknown as typeof fetch });
    expect((await understand(INPUT))?.intent).toBe("provide_slot");
  });

  it("rejects answers outside the schema", async () => {
    const understand = createSarvamUnderstander({ apiKey: "k", fetchImpl: (async () => okResponse({ ...GOOD, intents: ["write_a_poem"] })) as unknown as typeof fetch });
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

  it("keeps the whole understanding, retry included, inside the time budget", async () => {
    // Fake clock: the fetch takes 5 s of a 6 s budget, so 1 s is left: too little for a retry.
    let now = 0;
    let calls = 0;
    const attempts: LlmAttempt[] = [];
    const understand = createSarvamUnderstander({
      apiKey: "k",
      timeoutMs: 6000,
      clock: () => now,
      onAttempt: (a) => attempts.push(a),
      fetchImpl: (async () => {
        calls++;
        now += 5000;
        return new Response("busy", { status: 429 });
      }) as unknown as typeof fetch,
    });
    expect(await understand(INPUT)).toBeNull();
    expect(calls).toBe(1);
    expect(attempts).toEqual([{ ok: false, attempt: 1, latencyMs: 5000, error: "LLM HTTP 429" }]);
  });

  it("retries a fast failure when enough budget is left", async () => {
    let now = 0;
    let calls = 0;
    const understand = createSarvamUnderstander({
      apiKey: "k",
      clock: () => now,
      fetchImpl: (async () => {
        now += 300;
        return ++calls === 1 ? new Response("", { status: 429 }) : okResponse(GOOD);
      }) as unknown as typeof fetch,
    });
    expect((await understand(INPUT))?.slot).toBe("evening");
    expect(calls).toBe(2);
  });

  it("uses the strict schema with every field required", async () => {
    let body: { response_format: { json_schema: { schema: { required: string[]; properties: Record<string, unknown> } } } } | null = null;
    const understand = createSarvamUnderstander({
      apiKey: "k",
      fetchImpl: (async (_u: string, init: RequestInit) => {
        body = JSON.parse(String(init.body));
        return okResponse(GOOD);
      }) as unknown as typeof fetch,
    });
    await understand(INPUT);
    const schema = body!.response_format.json_schema.schema;
    expect(schema.required.sort()).toEqual(Object.keys(schema.properties).sort());
    expect(Object.keys(EMPTY_RAW).sort()).toEqual(Object.keys(schema.properties).sort());
  });

  it("loads scenario skills by reason, phase, open question and message cues; combined loads all", () => {
    expect(selectSkills({ ...INPUT, reason: "ADDRESS_ISSUE", openQuestion: "address", maskedText: "<ADDR_1>, <PIN_1>" })).toEqual(["address_issue"]);
    expect(selectSkills({ ...INPUT, reason: "CUSTOMER_REFUSED", openQuestion: "confirm", phase: "awaiting_confirmation", maskedText: "haan" })).toEqual(["refused", "awaiting_confirmation"]);
    expect(selectSkills({ ...INPUT, maskedText: "stop wasting my time" })).toContain("abuse_vs_stop");
    expect(selectSkills({ ...INPUT, maskedText: "give me a discount" })).toContain("discount_ask");
    const skills = buildUnderstandMessages({ ...INPUT, reason: "COD_NOT_READY", openQuestion: "prepaid_or_slot", maskedText: "link bhejo" }, "skills");
    const combined = buildUnderstandMessages({ ...INPUT, reason: "COD_NOT_READY", openQuestion: "prepaid_or_slot", maskedText: "link bhejo" }, "combined");
    expect(skills[0].content).toContain("SITUATION cod_not_ready");
    expect(skills[0].content).not.toContain("SITUATION address_issue");
    // The intent list (context switching) is in every variant.
    expect(skills[0].content).toContain("never_ordered");
    expect(combined[0].content).toContain("SITUATION address_issue");
    expect(combined.length).toBeGreaterThan(skills.length);
    // The customer's message is the last message.
    expect(skills[skills.length - 1].content).toContain("link bhejo");
  });

  it("prices models from the INR table", () => {
    expect(llmCostInr("sarvam-105b", 1_000_000, 1_000_000)).toBe(35);
    expect(llmCostInr("deepseekv4.1-flash-1017", 1_000_000, 0)).toBe(14);
  });
});
