// Brand DIY rules (src/lib/brands/config.ts) honoured by the engine.
import { describe, expect, it } from "vitest";
import { startConversation } from "@/lib/agent/engine";
import { applyOverride } from "@/lib/agent/overrides";
import { dayRulesFor, resolveRequest } from "@/lib/agent/time";
import { makeCtx, makePorts, MON_10, run } from "./agent.helpers";

const decisions = (r: Awaited<ReturnType<typeof run>>) => r.turns.flatMap((t) => t.decisions);

describe("reattemptWindowDays", () => {
  it("a 1-day window offers today and tomorrow only and turns 'day after tomorrow' down", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { reattemptWindowDays: 1 } });
    const opening = startConversation(ctx).replies.join(" ");
    expect(opening).toContain("Mon, 28 Dec and Tue, 29 Dec");
    const r = await run(ctx, ["day after tomorrow evening"]);
    const rej = decisions(r).find((d) => d.type === "slot_rejected");
    expect(rej?.detail.problem).toBe("beyond_window");
    expect(r.state.pending).toMatchObject({ type: "reattempt", dayOffset: 1, slot: "evening" });
    expect(r.last.replies.join(" ")).toMatch(/today or tomorrow/);
  });

  it("is clamped to the platform's 0..3 (a brand can only tighten)", () => {
    expect(dayRulesFor({ reattemptWindowDays: 7 }).maxOffset).toBe(3);
    expect(dayRulesFor({ reattemptWindowDays: -2 }).maxOffset).toBe(0);
    expect(dayRulesFor({ allowedSlots: [] }).slots).toEqual(["morning", "afternoon", "evening"]);
    expect(dayRulesFor({ allowedSlots: ["evening", "midnight"] }).slots).toEqual(["evening"]);
  });
});

describe("allowedSlots", () => {
  it("only-evening brands: the menu shows evening and a morning ask is moved to evening", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { allowedSlots: ["evening"] } });
    const opening = startConversation(ctx).replies.join(" ");
    expect(opening).toContain("evening");
    expect(opening).not.toContain("morning (till 12 noon)");
    const r = await run(ctx, ["tomorrow morning", "yes"]);
    expect(decisions(r).find((d) => d.type === "slot_rejected")?.detail.problem).toBe("slot_not_offered");
    expect(r.ports.writes).toEqual([expect.objectContaining({ type: "reattempt", dayOffset: 1, slot: "evening" })]);
  });

  it("resolveRequest never proposes a slot the brand does not offer", () => {
    const rules = dayRulesFor({ allowedSlots: ["morning", "afternoon"] });
    const res = resolveRequest(MON_10, 1, "evening", rules);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.suggestion).toEqual({ offset: 1, slot: null });
  });
});

describe("blockedPhrases", () => {
  it("a blocked phrase hands the chat to a person before any model call", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { blockedPhrases: ["legal notice", "consumer court"] } });
    const ports = makePorts({ understand: () => null });
    const r = await run(ctx, ["I will send a LEGAL   notice if this happens again"], ports);
    expect(r.state.phase).toBe("handed_off");
    expect(r.state.handoffReason).toBe("blocked_phrase");
    expect(r.last.handoff).toEqual({ reason: "blocked_phrase" });
    expect(ports.llmInputs).toHaveLength(0);
    // Positive control: without the rule the same message is just read normally.
    const plain = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["I will send a LEGAL   notice if this happens again"]);
    expect(plain.state.handoffReason).not.toBe("blocked_phrase");
  });

  it("STOP still wins over a blocked phrase", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { blockedPhrases: ["stop"] } });
    const r = await run(ctx, ["STOP"]);
    expect(r.state.phase).toBe("opted_out");
  });
});

describe("maxOffTopicTurns / maxUnclearTurns", () => {
  it("hands off after the brand's off-topic limit", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { maxOffTopicTurns: 1 } });
    const r = await run(ctx, ["who won the cricket match?"]);
    expect(r.state.handoffReason).toBe("off_topic_repeated");
  });

  it("hands off after the brand's unclear limit", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { maxUnclearTurns: 2 } });
    const r = await run(ctx, ["blah qwop", "zzzz xkcd"]);
    expect(r.state.handoffReason).toBe("not_understood");
    const dflt = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["blah qwop", "zzzz xkcd"]);
    // Under the default limit the conversation goes on; the day question isn't asked twice in the
    // same words, so the second time it offers the earliest slot instead.
    expect(dflt.state.phase).not.toBe("handed_off");
    expect(dflt.state.handoffReason).toBeUndefined();
  });
});

describe("templateOverrides", () => {
  it("uses a valid override, with placeholders filled, and records it", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", {
      brandCfg: {
        displayName: "Snitch",
        templateOverrides: {
          confirm_reattempt: { en: "Hey {name}! Booking {day}, {slot} for your {item}. Good to go? (Yes/No)" },
          done_reattempt: { en: "Locked in: {day}, {slot}. Team {brand} 🙌" },
        },
      },
    });
    const r = await run(ctx, ["tomorrow evening", "yes"]);
    expect(r.turns[0].replies.join(" ")).toBe("Hey Kavya! Booking Tuesday, 29 Dec (tomorrow), evening (4–8 PM) for your Kurta. Good to go? (Yes/No)");
    expect(r.turns[1].replies.join(" ")).toBe("Locked in: Tuesday, 29 Dec (tomorrow), evening (4–8 PM). Team Snitch 🙌");
    expect(decisions(r).filter((d) => d.type === "template_override_used")).toHaveLength(2);
    expect(r.ports.writes).toHaveLength(1);
  });

  it("ignores an override that fails the promise guard and sends the vetted default", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { brandCfg: { templateOverrides: { done_reattempt: { en: "Done for {day}, {slot}! You'll get a 10% discount on your next order." } } } });
    const r = await run(ctx, ["tomorrow evening", "yes"]);
    const done = r.turns[1].replies.join(" ");
    expect(done).toMatch(/^Done! ✅ Delivery of your Kurta is booked/);
    expect(done).not.toMatch(/discount/);
    expect(decisions(r)).toContainEqual({ type: "template_override_rejected", detail: { key: "done_reattempt", lang: "en", reason: "promise_guard" } });
  });

  it("ignores a read-back override that drops the day or slot, or uses an unknown placeholder", () => {
    const cfg = (t: string) => ({ templateOverrides: { confirm_reattempt: { en: t } } });
    expect(applyOverride(cfg("Booking {slot}. OK?"), "confirm_reattempt", "en", { day: "Tue", slot: "evening" }, "DEFAULT")).toEqual({ text: "DEFAULT", used: false, rejected: "missing_day" });
    expect(applyOverride(cfg("{day} {slot} {coupon}"), "confirm_reattempt", "en", { day: "Tue", slot: "evening" }, "DEFAULT").rejected).toBe("unknown_placeholder");
    // Other languages fall back to the default.
    expect(applyOverride(cfg("{day} {slot}"), "confirm_reattempt", "hi", { day: "Tue", slot: "evening" }, "DEFAULT").used).toBe(false);
  });

  it("a prepaid done override cannot drop the payment link", () => {
    const r = applyOverride({ templateOverrides: { done_prepaid: { en: "Switched to online payment." } } }, "done_prepaid", "en", { link: "https://pay.example/l/1" }, "DEFAULT");
    expect(r).toEqual({ text: "Switched to online payment.\nhttps://pay.example/l/1", used: true });
  });
});
