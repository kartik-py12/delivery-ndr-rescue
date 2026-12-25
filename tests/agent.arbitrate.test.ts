// Arbitration between the rules and the LLM (NLU_MODE=llm_first). Stub understanders only: no network.
import { describe, expect, it } from "vitest";
import { arbitrate, mentionCounts, unmaskField } from "@/lib/agent/arbitrate";
import { buildUnderstandMessages, createSarvamUnderstander, llmUnderstanding, rawParse } from "@/lib/agent/llm";
import { understand } from "@/lib/agent/nlu";
import type { LlmUnderstandInput } from "@/lib/agent/types";
import { maskPii } from "@/lib/pii/mask";
import { makeCtx, makePorts, run, THU_10 } from "./agent.helpers";

const decisions = (r: Awaited<ReturnType<typeof run>>) => r.turns.flatMap((t) => t.decisions);
const D = (offset: number | null, weekday: null | "sunday" | "tuesday" = null) => ({ offset, weekday, next_week: false, date_day: null, date_month: null });

describe("STOP and abuse", () => {
  it("a rules STOP opts out before any LLM call, whatever the model would say", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["provide_slot"], day: D(1), slot: "evening" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["STOP"], ports);
    expect(r.state.phase).toBe("opted_out");
    expect(ports.optOutCalls).toBe(1);
    expect(ports.llmInputs).toHaveLength(0);
  });

  it("'stop wasting my time' is abuse, never opt-out, even if the model says opt_out", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["opt_out"], opt_out: true, confidence: 0.95 }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["stop wasting my time you idiots"], ports);
    expect(ports.optOutCalls).toBe(0);
    expect(r.state.phase).toBe("closed");
    expect(JSON.stringify(decisions(r))).toContain("llm_opt_out_ignored");
  });

  it("an opt-out the rules miss is taken from a confident model", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["opt_out"], opt_out: true, confidence: 0.9 }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["please don't bother me with these texts anymore"], ports);
    expect(r.state.phase).toBe("opted_out");
    expect(ports.optOutCalls).toBe(1);
  });

  it("an unsure model's opt-out is not taken", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["opt_out"], opt_out: true, confidence: 0.5 }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["hmm whatever yaar"], ports);
    expect(r.state.phase).not.toBe("opted_out");
  });
});

describe("LLM failures fall back to the rules", () => {
  it("a hung model times out and the rules' reading stands", async () => {
    const ports = makePorts({ understand: () => new Promise(() => {}), llmTimeoutMs: 20 });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening"], ports);
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
    expect(decisions(r)).toContainEqual({ type: "llm_fallback_rules", detail: { mode: "llm_first", reason: "timeout" } });
  });

  it("a throwing or empty model leaves the rules' reading standing", async () => {
    const throwing = makePorts({ understand: () => Promise.reject(new Error("boom")) });
    const r1 = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["kal shaam"], throwing);
    expect(r1.state.pending).toMatchObject({ dayOffset: 1, slot: "evening" });
    const empty = makePorts({ understand: () => null });
    const r2 = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["kal shaam", "haan"], empty);
    expect(r2.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "evening" })]);
  });
});

describe("yes / no", () => {
  it("an LLM 'yes' with no read-back pending is ignored and writes nothing", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.95 }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["sure thing boss"], ports);
    expect(ports.writes).toEqual([]);
    expect(r.state.pending).toBeUndefined();
    expect(JSON.stringify(decisions(r))).toContain("llm_confirmation_ignored");
  });

  it("an LLM 'yes' answers a pending read-back, and only then is the action written", async () => {
    const answers = [llmUnderstanding({ intents: ["provide_slot"], day: D(1), slot: "evening" }), llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 })];
    let i = 0;
    const ports = makePorts({ understand: () => answers[i++] });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["after office tomorrow", "go for it mate"], ports);
    expect(r.turns[0].decisions.some((d) => d.type === "write_requested")).toBe(false);
    expect(ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "evening" })]);
    expect(ports.llmInputs[1].pending).toBe("reattempt");
  });

  it("a bare token the rules are sure of keeps the rules' reading", async () => {
    const answers = [llmUnderstanding({ intents: ["provide_slot"], day: D(1), slot: "evening" }), llmUnderstanding({ intents: ["confirm_no"], confirmation: "no" })];
    let i = 0;
    const ports = makePorts({ understand: () => answers[i++] });
    await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "👍"], ports);
    expect(ports.writes).toHaveLength(1);
  });
});

describe("dates: the model names a day, code applies the rules", () => {
  it("'next Sunday' from the model still hits the no-Sunday rule", async () => {
    // Thursday 31 Dec: Sunday 3 Jan is inside the 3-day window, so only the Sunday rule can stop it.
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["provide_slot"], day: D(null, "sunday"), slot: "morning" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE", { now: THU_10 }), ["aana next ravi ko morning mein"], ports);
    const rej = decisions(r).find((d) => d.type === "slot_rejected");
    expect(rej?.detail.problem).toBe("sunday");
    expect(r.state.pending).toMatchObject({ type: "reattempt", slot: "morning" });
    expect((r.state.pending as { dayOffset: number }).dayOffset).not.toBe(3);
    expect(r.last.replies.join(" ")).toMatch(/Sunday/);
  });

  it("a past calendar date from the model is rejected by code", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["provide_slot"], day: { offset: null, weekday: null, next_week: false, date_day: 26, date_month: 12 }, slot: "evening" }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["chhabbees ko shaam"], ports);
    expect(decisions(r).find((d) => d.type === "slot_rejected")?.detail.problem).toBe("past_date");
  });

  it("rules win on a single explicit day; the model wins when the message corrects itself", () => {
    const text1 = "tomorrow evening";
    const u1 = understand(text1, { openQuestion: "slot", goal: "reattempt" });
    const a1 = arbitrate(u1, llmUnderstanding({ intents: ["provide_slot"], day: D(2), slot: "evening" }), { text: text1, map: {}, phase: "collecting", openQuestion: "slot", pending: null });
    expect(a1.u.day).toEqual({ kind: "offset", offset: 1 });
    const text2 = "tomorrow, no wait, day after evening";
    const u2 = understand(text2, { openQuestion: "slot", goal: "reattempt" });
    const a2 = arbitrate(u2, llmUnderstanding({ intents: ["provide_slot"], day: D(2), slot: "evening" }), { text: text2, map: {}, phase: "collecting", openQuestion: "slot", pending: null });
    expect(a2.u.day).toEqual({ kind: "offset", offset: 2 });
    expect(mentionCounts("kal nahi, parso shaam").days).toBe(2);
  });

  it("time of day is meaning: a confident model maps 'after 6' to evening", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["provide_slot"], day: D(2), slot: "evening", confidence: 0.9 }) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["I'll be home only after 6 the day after"], ports);
    expect(r.state.pending).toMatchObject({ dayOffset: 2, slot: "evening" });
  });
});

describe("address placeholders", () => {
  const known = { names: ["Kavya Sharma"], addressLines: ["108, Civil Lines"], pincode: "400013" };

  it("unmasks placeholder-bearing fields locally into the customer's exact text", () => {
    const text = "New address: Flat 9B, Rose Villa, Hill Road, near Hanuman temple, 400050";
    const { masked, map } = maskPii(text, known, { keepLandmarks: true });
    expect(masked).not.toContain("Rose Villa");
    expect(masked).not.toContain("400050");
    expect(masked).toContain("Hanuman temple"); // public landmark stays readable for the model
    const ph = Object.keys(map);
    const line1 = ph.filter((p) => p.startsWith("<ADDR")).join(", ");
    const pin = ph.find((p) => p.startsWith("<PIN"))!;
    const u = understand(text, { openQuestion: "address", goal: "address_update" });
    const a = arbitrate({ ...u, address: null }, llmUnderstanding({ intents: ["provide_address", "provide_pincode"], address: { line1, landmark: "Hanuman temple", city: null, pincode: pin } }), {
      text,
      map,
      phase: "collecting",
      openQuestion: "address",
      pending: null,
    });
    expect(a.u.address).toMatchObject({ line1: "Flat 9B, Rose Villa, Hill Road", landmark: "Hanuman temple", pincode: "400050" });
  });

  it("drops a field with words the customer never wrote, or an unknown placeholder", () => {
    expect(unmaskField("<ADDR_1>, Palm Beach Road", { "<ADDR_1>": "Flat 2" }, "Flat 2, Sea View")).toBeNull();
    expect(unmaskField("<ADDR_7>", { "<ADDR_1>": "Flat 2" }, "Flat 2, Sea View")).toBeNull();
    expect(unmaskField("<ADDR_1>, Sea View", { "<ADDR_1>": "Flat 2" }, "Flat 2, Sea View")).toBe("Flat 2, Sea View");
  });

  it("the pincode digits come from code: a model pincode not in the text is ignored", () => {
    const text = "Flat 12, Lake View Apartments, MG Road, 560034";
    const u = understand(text, { openQuestion: "address", goal: "address_update" });
    const a = arbitrate(u, llmUnderstanding({ intents: ["provide_pincode"], address: { line1: null, landmark: null, city: null, pincode: "560099" } }), { text, map: {}, phase: "collecting", openQuestion: "address", pending: null });
    expect(a.u.address?.pincode).toBe("560034");
  });

  it("end to end: the engine writes the unmasked address after a yes", async () => {
    const ctx = makeCtx("ADDRESS_ISSUE");
    const ports = makePorts({
      understand: (i: LlmUnderstandInput) => {
        if (i.phase === "awaiting_confirmation") return llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes" });
        const phs = [...i.maskedText.matchAll(/<(ADDR|PIN)_\d+>/g)].map((m) => m[0]);
        return llmUnderstanding({ intents: ["provide_address", "provide_pincode"], address: { line1: phs.filter((p) => p.startsWith("<ADDR")).join(", "), landmark: "SBI ATM", city: null, pincode: phs.find((p) => p.startsWith("<PIN")) ?? null } });
      },
    });
    const r = await run(ctx, ["sahi wala: Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038", "yes"], ports);
    expect(ports.writes).toEqual([{ type: "address_update", line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", city: "Mumbai", pincode: "560038" }]);
    expect(ports.llmInputs[0].maskedText).not.toMatch(/Shanti|560038|302/);
    expect(r.state.phase).toBe("done");
  });
});

describe("PII never reaches the prompt", () => {
  const SECRETS = ["9876543210", "Flat 302", "Shanti Apartments", "Kavya", "Sharma", "560038"];
  const leaks = (body: string) => SECRETS.filter((s) => body.includes(s));

  it("positive control: the leak check flags an unmasked prompt", () => {
    const raw = "Kavya Sharma here, call 9876543210. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038";
    const body = JSON.stringify(buildUnderstandMessages({ reason: "ADDRESS_ISSUE", phase: "collecting", openQuestion: "address", lang: "en", maskedText: raw }));
    expect(leaks(body).sort()).toEqual([...SECRETS].sort());
  });

  it("captured request bodies hold no phone, address line, name or pincode", async () => {
    const bodies: string[] = [];
    const understandFn = createSarvamUnderstander({
      apiKey: "k",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(rawParse({ intents: ["provide_address"] })) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
      }) as unknown as typeof fetch,
    });
    const ports = makePorts({ understand: understandFn });
    await run(makeCtx("ADDRESS_ISSUE"), ["Kavya Sharma here, call 9876543210. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038", "ok"], ports);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    for (const b of bodies) expect(leaks(b)).toEqual([]);
  });
});

describe("a named new choice beats a model yes to the old read-back", () => {
  // Live, the model read "haan online kar deta hu, link bhej do" as a plain yes with no prepaid, so the
  // waiting slot read-back was confirmed and a reattempt written. The customer asked for the link.
  const model = (i: LlmUnderstandInput) =>
    /online/i.test(i.maskedText)
      ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 })
      : /^haan$/i.test(i.maskedText.trim())
        ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 })
        : llmUnderstanding({ intents: ["provide_slot"], day: D(2), slot: "morning", confidence: 0.9 });

  it("switches to prepaid when the rules hear 'online ... link bhej do' and the model does not", async () => {
    const ports = makePorts({ understand: model });
    const r = await run(makeCtx("COD_NOT_READY"), ["parso subah", "haan online kar deta hu, link bhej do", "haan"], ports);
    expect(ports.writes).toEqual([expect.objectContaining({ type: "prepaid" })]);
    expect(JSON.stringify(decisions(r))).toContain("prepaid:rules_new_choice");
  });

  it("a refused prepaid offer stays refused", async () => {
    const ports = makePorts({ understand: () => llmUnderstanding({ intents: ["confirm_no"], confirmation: "no", confidence: 0.9 }) });
    const r = await run(makeCtx("COD_NOT_READY"), ["online nahi karna, cash hi dunga"], ports);
    expect(ports.writes.filter((w) => w.type === "prepaid")).toHaveLength(0);
    expect(r.state.pending?.type).not.toBe("prepaid");
  });
});
