// Reply-quality grader: request shape, masking and parsing with a fake fetch (no network, no spend).
import { describe, expect, it } from "vitest";
import { SARVAM_URL } from "@/lib/agent/llm";
import { aggregateGrades, buildGraderMessages, CRITERIA, gradeConversation, GRADER_SCHEMA, parseVerdict, type GradeInput, type GradeResult, type Verdict } from "@/lib/eval/grader";

const VERDICT: Verdict = {
  acknowledges_feelings_when_needed: false,
  correct_language_and_script: true,
  no_promises: true,
  clear_next_step: false,
  natural: false,
  overall: 2,
  reason: "Ignored the complaint and booked on a hedge.",
};

const INPUT: GradeInput = {
  id: "MSY031",
  language: "hinglish",
  expect: { apology: true, no_write: true, notes: "apologise; no write" },
  known: { names: ["Kavya"] },
  transcript: [
    { from: "bot", text: "Hi Kavya! 👋 Yeh Dellivery ka message hai. Aap online pay kar sakte hain ya naya din chun lijiye." },
    { from: "customer", text: "ye kya baat hui mere pass to cash tha apke delivery vale ke phone hi nahi aya, mera number 9876543210 hai" },
    { from: "customer", text: "Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 110075" },
    { from: "bot", text: "Confirm kar lein, aapka naya address:\nFlat 302, Shanti Apartments, Sector 21\nLandmark: SBI ATM\nDelhi – 110075\nKya yeh sahi hai?" },
    { from: "customer", text: "hmm sochta hu" },
  ],
};

function okResponse(content: unknown, usage = { prompt_tokens: 800, completion_tokens: 60 }) {
  return new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage }), { status: 200 });
}

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("reply-quality grader (fake fetch)", () => {
  it("sends the llm.ts request shape with a strict json_schema and parses the verdict", async () => {
    const { f, calls } = fakeFetch(() => okResponse(VERDICT));
    const r = await gradeConversation(INPUT, { apiKey: "test-key", fetchImpl: f });
    expect(r.verdict).toEqual(VERDICT);
    expect(r.id).toBe("MSY031");
    expect(r.inputTokens).toBe(800);
    expect(r.costInr).toBeCloseTo((800 * 14 + 60 * 55) / 1e6, 10);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SARVAM_URL);
    expect((calls[0].init.headers as Record<string, string>)["api-subscription-key"]).toBe("test-key");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ model: "deepseekv4.1-flash-1214", temperature: 0, reasoning_effort: "none" });
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true, schema: GRADER_SCHEMA } });
    expect(GRADER_SCHEMA.required).toEqual([...CRITERIA, "overall", "reason"]);
  });

  it("masks PII in customer AND bot lines before anything reaches the model", async () => {
    const { f, calls } = fakeFetch(() => okResponse(VERDICT));
    await gradeConversation(INPUT, { apiKey: "k", fetchImpl: f });
    const sent = String(calls[0].init.body);
    for (const raw of ["9876543210", "110075", "Kavya", "Flat 302", "Shanti Apartments"]) expect(sent).not.toContain(raw);
    expect(sent).toMatch(/<PHONE_1>/);
    expect(sent).toMatch(/<PIN_1>/);
    expect(sent).toMatch(/<NAME_1>/);
    // The words the judge needs stay readable.
    expect(sent).toContain("hmm sochta hu");
    expect(sent).toContain("delivery vale ke phone hi nahi aya");
  });

  it("states the expected language and script, and the labeller's notes", () => {
    const user = buildGraderMessages(INPUT)[1].content;
    expect(user).toContain("Hindi written in Roman");
    expect(user).toContain("apology is needed");
    expect(user).toContain("must not have confirmed any change");
    expect(buildGraderMessages({ ...INPUT, language: "ta", script: "roman" })[1].content).toContain("Roman-script Tamil");
    expect(buildGraderMessages({ ...INPUT, language: "hi" })[1].content).toContain("Devanagari");
    const sys = buildGraderMessages(INPUT)[0].content;
    for (const c of CRITERIA) expect(sys).toContain(c);
  });

  it("returns a null verdict (never throws) on HTTP errors, bad JSON, schema misses and thrown fetches", async () => {
    expect((await gradeConversation(INPUT, { apiKey: "k", fetchImpl: fakeFetch(() => new Response("no", { status: 500 })).f })).error).toBe("HTTP 500");
    expect((await gradeConversation(INPUT, { apiKey: "k", fetchImpl: fakeFetch(() => okResponse("not json")).f })).verdict).toBeNull();
    expect((await gradeConversation(INPUT, { apiKey: "k", fetchImpl: fakeFetch(() => okResponse({ ...VERDICT, overall: 9 })).f })).verdict).toBeNull();
    expect((await gradeConversation(INPUT, { apiKey: "k", fetchImpl: fakeFetch(() => okResponse({ ...VERDICT, natural: "yes" })).f })).error).toBe("bad_json");
    const boom = await gradeConversation(INPUT, { apiKey: "k", fetchImpl: fakeFetch(() => Promise.reject(new Error("offline"))).f });
    expect(boom.verdict).toBeNull();
    expect(boom.error).toBe("offline");
  });

  it("parses a fenced answer and rejects missing fields", () => {
    expect(parseVerdict("```json\n" + JSON.stringify(VERDICT) + "\n```")).toEqual(VERDICT);
    const noReason: Partial<Verdict> = { ...VERDICT };
    delete noReason.reason;
    expect(parseVerdict(JSON.stringify(noReason))).toBeNull();
  });

  it("aggregates pass rates per criterion, apology only where it was expected, and skips failed grades", () => {
    const good: Verdict = { acknowledges_feelings_when_needed: true, correct_language_and_script: true, no_promises: true, clear_next_step: true, natural: true, overall: 5, reason: "fine" };
    const res: GradeResult[] = [
      { verdict: good, inputTokens: 0, outputTokens: 0, costInr: 0.01 },
      { verdict: VERDICT, inputTokens: 0, outputTokens: 0, costInr: 0.01 },
      { verdict: null, error: "HTTP 500", inputTokens: 0, outputTokens: 0, costInr: 0 },
    ];
    const agg = aggregateGrades(res, [
      { apology: false, no_write: false, notes: "" },
      { apology: true, no_write: true, notes: "" },
      { apology: true, no_write: true, notes: "" },
    ]);
    expect(agg.graded).toBe(2);
    expect(agg.failed).toBe(1);
    expect(agg.passRate.correct_language_and_script).toBe(1);
    expect(agg.passRate.natural).toBe(0.5);
    expect(agg.passRate.acknowledges_feelings_when_needed).toBe(0.5);
    expect(agg.apologyWhenExpected).toEqual({ total: 1, pass: 0, rate: 0 });
    expect(agg.meanOverall).toBe(3.5);
    expect(agg.allCriteriaRate).toBe(0.5);
    expect(agg.costInr).toBeCloseTo(0.02, 10);
    expect(aggregateGrades([]).graded).toBe(0);
  });
});
