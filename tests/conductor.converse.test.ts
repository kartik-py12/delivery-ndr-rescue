// The conductor's model call (Sarvam, OpenAI-style chat completions) with a fake fetch: request
// shape, parsing into a ModelTurn, the time budget, one retry, usage reporting. No network.
import { describe, expect, it } from "vitest";
import { CONVERSE_SCHEMA, createSarvamConverser, parseModelTurn } from "@/lib/agent/conductor/converse";
import type { ConverseInput } from "@/lib/agent/conductor/contract";
import { SARVAM_URL } from "@/lib/agent/llm";

const INPUT: ConverseInput = {
  channel: "chat",
  system: "SYSTEM PROMPT",
  messages: [
    { role: "assistant", content: "Hi, this is Dellivery." },
    { role: "user", content: "tomorrow evening" },
  ],
};

const answer = (o: unknown) => JSON.stringify(o);
const GOOD = { reply: "Shall I book tomorrow evening?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-26", slot: "evening", line1: null, landmark: null, city: null, pincode: null, reason: null } };

function okResponse(content: string, usage = { prompt_tokens: 1000, completion_tokens: 60 }) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200, headers: { "content-type": "application/json" } });
}

function fakeFetch(responses: (Response | "hang" | Error)[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    const r = responses[calls.length - 1];
    if (r === undefined) throw new Error("unexpected call");
    if (r instanceof Error) throw r;
    if (r === "hang")
      return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    return r;
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("parseModelTurn", () => {
  it("reads a full answer into the contract shape", () => {
    expect(parseModelTurn(answer(GOOD))).toMatchObject({ reply: "Shall I book tomorrow evening?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } });
  });

  it("accepts fenced JSON and a sparse action (missing fields become empty)", () => {
    const t = parseModelTurn("```json\n" + answer({ reply: "ok", language: "hi", action: { kind: "propose_address", line1: "<ADDR_1>", city: "Pune", pincode: "<PIN_1>" } }) + "\n```");
    expect(t).toMatchObject({ reply: "ok", language: "hi", action: { kind: "propose_address", line1: "<ADDR_1>", landmark: null, city: "Pune", pincode: "<PIN_1>" } });
    expect(parseModelTurn(answer({ reply: "", language: "en", action: { kind: "propose_reattempt" } }))?.action).toEqual({ kind: "propose_reattempt", date: "", slot: "" });
    expect(parseModelTurn(answer({ reply: "Sorry", language: "ta", action: { kind: "handoff" } }))?.action).toEqual({ kind: "handoff", reason: "" });
  });

  it("maps every action kind", () => {
    for (const kind of ["none", "propose_prepaid", "confirm", "opt_out"]) expect(parseModelTurn(answer({ reply: "x", language: "en", action: { kind } }))?.action).toEqual({ kind });
    expect(parseModelTurn(answer({ reply: "x", language: "en", action: { kind: "propose_return", reason: "not needed" } }))?.action).toEqual({ kind: "propose_return", reason: "not needed" });
    expect(parseModelTurn(answer({ reply: "x", language: "en", action: { kind: "close", reason: "done" } }))?.action).toEqual({ kind: "close", reason: "done" });
  });

  it("rejects what isn't the schema", () => {
    expect(parseModelTurn("not json")).toBeNull();
    expect(parseModelTurn(answer({ reply: "x", language: "fr", action: { kind: "none" } }))).toBeNull();
    expect(parseModelTurn(answer({ reply: "x", language: "en", action: { kind: "book_now" } }))).toBeNull();
    expect(parseModelTurn(answer({ reply: 3, language: "en", action: { kind: "none" } }))).toBeNull();
    expect(parseModelTurn(answer({ reply: "x", language: "en" }))).toBeNull();
  });

  it("the strict schema requires every field", () => {
    expect(CONVERSE_SCHEMA.required).toEqual(["reply", "language", "action", "flags"]);
    expect(CONVERSE_SCHEMA.properties.action.required).toContain("kind");
    expect(CONVERSE_SCHEMA.properties.action.properties.kind.enum).toContain("propose_reattempt");
  });
});

describe("createSarvamConverser", () => {
  it("sends the system prompt and the conversation, reasoning off, JSON schema, and reports usage", async () => {
    const { f, calls } = fakeFetch([okResponse(answer(GOOD))]);
    const usage: unknown[] = [];
    const converse = createSarvamConverser({ apiKey: "k", fetchImpl: f, onUsage: (u) => usage.push(u) });
    const t = await converse(INPUT);
    expect(t?.action).toEqual({ kind: "propose_reattempt", date: "2026-12-26", slot: "evening" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SARVAM_URL);
    const body = calls[0].body;
    expect(body.reasoning_effort).toBe("none");
    expect((body.response_format as { type: string }).type).toBe("json_schema");
    expect(body.messages).toEqual([{ role: "system", content: "SYSTEM PROMPT" }, ...INPUT.messages]);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ inputTokens: 1000, outputTokens: 60 });
    expect((usage[0] as { costInr: number }).costInr).toBeGreaterThan(0);
  });

  it("puts retry feedback at the end of the system prompt", async () => {
    const { f, calls } = fakeFetch([okResponse(answer(GOOD))]);
    await createSarvamConverser({ apiKey: "k", fetchImpl: f })({ ...INPUT, feedback: "Sunday 27 Dec is not bookable." });
    const sys = (calls[0].body.messages as { role: string; content: string }[])[0];
    expect(sys.role).toBe("system");
    expect(sys.content.startsWith("SYSTEM PROMPT")).toBe(true);
    expect(sys.content).toContain("Sunday 27 Dec is not bookable.");
  });

  it("retries once on bad JSON or an HTTP error, then gives up with null", async () => {
    const a = fakeFetch([okResponse("garbage"), okResponse(answer(GOOD))]);
    expect((await createSarvamConverser({ apiKey: "k", fetchImpl: a.f })(INPUT))?.reply).toBe(GOOD.reply);
    expect(a.calls).toHaveLength(2);
    const b = fakeFetch([new Response("x", { status: 500 }), new Response("x", { status: 502 })]);
    expect(await createSarvamConverser({ apiKey: "k", fetchImpl: b.f })(INPUT)).toBeNull();
    expect(b.calls).toHaveLength(2);
    const c = fakeFetch([new Error("network down"), okResponse(answer(GOOD))]);
    expect((await createSarvamConverser({ apiKey: "k", fetchImpl: c.f })(INPUT))?.language).toBe("en");
  });

  it("stays inside the channel's time budget: a hung call returns null, no retry without time left", async () => {
    const a = fakeFetch(["hang", "hang"]);
    const attempts: unknown[] = [];
    const t0 = Date.now();
    const r = await createSarvamConverser({ apiKey: "k", fetchImpl: a.f, budgetMs: { chat: 5000, voice: 40 }, onAttempt: (x) => attempts.push(x) })({ ...INPUT, channel: "voice" });
    expect(r).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(a.calls).toHaveLength(1);
    expect(attempts).toEqual([expect.objectContaining({ ok: false, error: "timeout" })]);
  });

  it("voice asks for a shorter answer than chat", async () => {
    const a = fakeFetch([okResponse(answer(GOOD)), okResponse(answer(GOOD))]);
    const c = createSarvamConverser({ apiKey: "k", fetchImpl: a.f });
    await c(INPUT);
    await c({ ...INPUT, channel: "voice" });
    expect(Number(a.calls[1].body.max_tokens)).toBeLessThan(Number(a.calls[0].body.max_tokens));
  });
});

describe("conductorModel", () => {
  it("takes an allowed explicit model, ignores an unknown one", async () => {
    const { conductorModel } = await import("@/lib/agent/conductor/converse");
    expect(conductorModel("glm5.3")).toBe("glm5.3");
    expect(conductorModel("gpt-who-knows")).not.toBe("gpt-who-knows");
  });
});

describe("schemaFor", () => {
  it("takes forbidden action kinds out of the enum, leaves the rest", async () => {
    const { schemaFor, CONVERSE_SCHEMA } = await import("@/lib/agent/conductor/converse");
    const kinds = (s: typeof CONVERSE_SCHEMA) => [...(s.properties.action.properties.kind.enum as readonly string[])];
    expect(kinds(schemaFor(["confirm"]))).not.toContain("confirm");
    expect(kinds(schemaFor(["confirm"]))).toContain("propose_reattempt");
    expect(schemaFor()).toBe(CONVERSE_SCHEMA);
  });
});
