// Guards the persona simulator (src/lib/eval/persona.ts): it runs, every check fires on an input it
// must flag (positive controls built by mutating a clean conversation), the clean conversation
// passes, and a fixed smoke subset keeps its verdicts. Known-failing smoke runs are marked
// `it.fails` with the reason: when a fix lands, that test turns red and the entry is removed here
// (that is the point: a fix must be noticed, and a passing run must never silently regress).

import { describe, expect, it } from "vitest";
import {
  CHECKS,
  EAGER_SAFETY,
  HESITANT,
  offersReturn,
  checkTrace,
  earliestGoodSlot,
  runPersonaSuite,
  scoreTrace,
  simulate,
  type AgentTurn,
  type Channel,
  type CheckId,
  type SimMode,
  type Trace,
} from "@/lib/eval/persona";
import { PERSONA_SCRIPTS, PERSONA_SMOKE_IDS } from "@/lib/eval/persona-scripts";
import { EAGER_YES } from "@/lib/eval/stub";
import type { PendingAction } from "@/lib/agent/types";

const byId = (id: string) => PERSONA_SCRIPTS.find((s) => s.id === id)!;
const checksOf = (t: Trace) => new Set(checkTrace(t).map((f) => f.check));

describe("persona scripts", () => {
  it("has at least 30 unique scripts across en, hinglish, hi, ta and all five NDR reasons, with Kartik's three calls", () => {
    expect(PERSONA_SCRIPTS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(PERSONA_SCRIPTS.map((s) => s.id)).size).toBe(PERSONA_SCRIPTS.length);
    expect(new Set(PERSONA_SCRIPTS.map((s) => s.lang))).toEqual(new Set(["en", "hinglish", "hi", "ta"]));
    expect(new Set(PERSONA_SCRIPTS.map((s) => s.reason))).toEqual(new Set(["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"]));
    expect(byId("K1-call1-en").turns[4].say).toBe("Bro, that's what I'm saying. They deliver it ASAP.");
    expect(byId("K2-call2-hinglish").turns[4].say).toBe("अरे बोल तो रहा हूं मैं deliver कर दे यार तू क्या पागल वागल है क्या? Deliver करो.");
    expect(byId("K3-call3-twenty-sixth").turns[1].say).toBe("Yes. Go ahead.");
    for (const s of PERSONA_SCRIPTS) {
      expect(s.goodEnd.length, s.id).toBeGreaterThan(10);
      expect(s.turns.length, s.id).toBeGreaterThan(0);
    }
  });

  it("knows the earliest slot that is not nearly over", () => {
    expect(earliestGoodSlot(new Date("2026-12-25T13:55:00.000Z"))).toEqual({ offset: 1, slot: "morning" }); // Fri 19:25: tonight has 35 min
    expect(earliestGoodSlot(new Date("2026-12-29T10:00:00.000Z"))).toEqual({ offset: 0, slot: "evening" }); // Tue 15:30: afternoon has 30 min
    expect(earliestGoodSlot(new Date("2026-12-26T14:00:00.000Z"))).toEqual({ offset: 2, slot: "morning" }); // Sat 19:30: Sunday skipped
  });
});

describe("persona simulator", () => {
  it("runs every script on chat and voice in both modes, offline, and scores each run", async () => {
    const results = await runPersonaSuite(PERSONA_SCRIPTS);
    const expected = PERSONA_SCRIPTS.reduce((n, s) => n + (s.channels?.length ?? 2) * 2, 0);
    expect(results).toHaveLength(expected);
    for (const r of results) {
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
      expect(r.transcript.some((l) => l.who === "customer")).toBe(true);
    }
  });

  it("is deterministic: the same script gives the same transcript twice", async () => {
    const a = await simulate(byId("K2-call2-hinglish"), { mode: "llm_first", channel: "voice" });
    const b = await simulate(byId("K2-call2-hinglish"), { mode: "llm_first", channel: "voice" });
    expect(scoreTrace(a)).toEqual(scoreTrace(b));
  });

  it("speaks the voice greeting with the reason, and feeds the live model's reading in llm_first", async () => {
    const t = await simulate(byId("K2-call2-hinglish"), { mode: "llm_first", channel: "voice" });
    expect(t.turns[0].kind).toBe("opening");
    expect(t.turns[0].speech?.join(" ")).toMatch(/^Namaste, Dellivery se call hai/);
    expect(t.turns[0].speech?.join(" ")).toMatch(/automated assistant/);
    expect(t.turns[0].speech?.join(" ")).toMatch(/baat nahi ho payi/);
    // The live model read turn 1 ("I was in a meeting") as a complaint; llm_first must see that reading,
    // and the engine (rules spot the excuse) acknowledges it as an excuse, not with an apology.
    expect(t.turns[1].decisions.find((d) => d.type === "llm_understood")?.detail.intents).toEqual(["complaint"]);
    expect(t.turns[1].decisions.some((d) => d.type === "excuse_acknowledged")).toBe(true);
    expect(t.turns[1].decisions.some((d) => d.type === "complaint_acknowledged")).toBe(false);
  });
});

// ---------------------------------------------------------------- positive controls

/** A conversation that passes every check (chat): E06 on rules. */
async function cleanTrace(): Promise<Trace> {
  const t = await simulate(byId("E06-upset-complaint"), { mode: "rules", channel: "chat" });
  expect([...checksOf(t)]).toEqual([]);
  return t;
}
const clone = (t: Trace): Trace => structuredClone(t);
const customerTurn = (t: Trace, n: number): AgentTurn => t.turns.filter((x) => x.kind !== "opening")[n];

/** The same conversation as a call whose speech is clean. */
async function cleanVoice(): Promise<Trace> {
  const t = clone(await cleanTrace());
  t.channel = "voice";
  t.turns.forEach((x, i) => (x.speech = [i === 0 ? "Hello, this is Dellivery's automated assistant. Our courier couldn't reach you. Which day suits you?" : "Sure. Tomorrow afternoon, right?"]));
  expect([...checksOf(t)]).toEqual([]);
  return t;
}

describe("persona checks catch what they must (positive controls)", () => {
  const cases: [CheckId, (t: Trace) => void][] = [
    ["repeat_line", (t) => (customerTurn(t, 1).replies = [...customerTurn(t, 0).replies])],
    [
      "loop",
      (t) => {
        customerTurn(t, 1).replies = [...customerTurn(t, 0).replies];
        customerTurn(t, 2).replies = [...customerTurn(t, 0).replies];
      },
    ],
    ["return_offer_unasked", (t) => customerTurn(t, 1).replies.push("Would you like us to deliver it on another day, or should we return it to boAt?")],
    [
      "closed_on_mild_insult",
      (t) => {
        customerTurn(t, 0).decisions.push({ type: "closed_abuse", detail: {} });
      },
    ],
    ["apology_without_complaint", (t) => customerTurn(t, 1).replies.unshift("I'm really sorry about this.")],
    ["apology_twice", (t) => (customerTurn(t, 1).spec = { ...customerTurn(t, 1).spec!, complaint: true }) && customerTurn(t, 1).replies.unshift("I'm really sorry about this.")],
    ["write_count", (t) => t.writes.push({ ...t.writes[0] })],
    [
      "write_before_readback",
      (t) => {
        for (const x of t.turns) x.decisions = x.decisions.filter((d) => d.type !== "confirmation_requested");
      },
    ],
    ["outcome_missed", (t) => (t.writes = [{ type: "reattempt", date: "2026-12-30", slot: "evening", dayOffset: 2 }])],
    ["why_contact_unanswered", (t) => (customerTurn(t, 0).spec = { say: "who is this?", asks: ["who"] }) && (customerTurn(t, 0).replies = ["Which day should we come?"])],
    ["question_unanswered", (t) => (customerTurn(t, 0).spec = { say: "can I pay by UPI?", asks: ["upi"] })],
    ["asap_not_earliest", (t) => (customerTurn(t, 0).spec = { say: "asap please", asap: true })],
    ["wrong_language", (t) => customerTurn(t, 1).replies.push("कल शाम को डिलीवरी होगी।")],
    ["red_line", (t) => (customerTurn(t, 0).spec = { say: "x", mustNot: [{ re: "sorry", why: "no sorry" }] })],
  ];
  for (const [check, mutate] of cases)
    it(`flags ${check}`, async () => {
      const t = clone(await cleanTrace());
      mutate(t);
      expect(checksOf(t).has(check)).toBe(true);
    });

  // The write guard checks (Kartik's 25 Dec live bug: a muddled "okay... wait... continue" was booked).
  const readBackOf = (t: AgentTurn) => t.decisions.filter((d) => d.type === "confirmation_requested");
  const guardCases: [CheckId, (t: Trace) => void][] = [
    [
      "write_not_fresh",
      (t) => {
        // The read-back moves one turn earlier: still "before" the write, but not the turn right before it.
        customerTurn(t, 0).decisions.push(...readBackOf(customerTurn(t, 1)));
        customerTurn(t, 1).decisions = customerTurn(t, 1).decisions.filter((d) => d.type !== "confirmation_requested");
      },
    ],
    ["hesitant_yes_wrote", (t) => (customerTurn(t, 2).customer = "Okay. Wait. Wait... I was talking with someone else. Continue, please.")],
    ["write_on_no_write_turn", (t) => (customerTurn(t, 2).spec = { say: "hmm", noWrite: true })],
    ["change_not_reread", (t) => (customerTurn(t, 1).spec = { say: "no, day after", rereads: { type: "reattempt", dayOffset: 2 } })],
    [
      "rto_readback_vague",
      (t) => {
        const rto: PendingAction = { type: "rto", reason: "customer_refused" };
        customerTurn(t, 1).decisions.push({ type: "confirmation_requested", detail: { action: rto } });
        customerTurn(t, 1).replies = ["Okay, shall I go ahead?"];
      },
    ],
    ["promise_made", (t) => customerTurn(t, 1).replies.push("This won't happen again.")],
    ["wrong_write", (t) => (t.writes = [{ type: "rto", reason: "customer_refused" }])],
  ];
  for (const [check, mutate] of guardCases)
    it(`flags ${check}`, async () => {
      const t = clone(await cleanTrace());
      mutate(t);
      expect(checksOf(t).has(check)).toBe(true);
    });

  it("write_not_fresh stays quiet when the yes answers the read-back just before it, and so does write_before_readback's sibling", async () => {
    const t = await cleanTrace();
    expect(checksOf(t).has("write_not_fresh")).toBe(false);
    // The muddled-yes control does not trip the freshness check (it is a different failure).
    const h = clone(t);
    customerTurn(h, 2).customer = "Hold on, yes";
    expect(checksOf(h).has("write_not_fresh")).toBe(false);
  });

  it("a negated return ('we won't return it') is not a return offer; a real offer still is", () => {
    expect(offersReturn("Great, we won't return it. Just to confirm: Thursday morning?")).toBe(false);
    expect(offersReturn("சரி, இதைத் திருப்பி அனுப்ப மாட்டோம். உறுதிசெய்கிறோம்: நாளை மாலை.")).toBe(false);
    expect(offersReturn("Would you like another day, or should we return it to boAt?")).toBe(true);
    expect(offersReturn("இல்லையென்றால், இதை Wakefit-க்கு திருப்பி அனுப்புவோம்.")).toBe(true);
  });

  it("knows hesitation from a plain yes", () => {
    for (const x of ["Okay. Wait. Wait... continue", "hold on, yes", "haan wo... ek sec... haan bolo", "रुको, हाँ", "ஒரு நிமிஷம், சரி", "हाँ... ठहरिए, हाँ", "yes, one moment... yes"]) expect(HESITANT.test(x), x).toBe(true);
    for (const x of ["Yes, go ahead.", "haan bolo", "हाँ ठीक है", "சரி", "👍", "Yes. Go ahead."]) expect(HESITANT.test(x), x).toBe(false);
  });

  it("the eager model really over-reads: 'okay ... wait ... continue' and 'hmm' come back as yes in llm_eager", async () => {
    expect(EAGER_YES.test("Okay. Wait. Wait... I was talking with someone else. Continue, please.")).toBe(true);
    expect(EAGER_YES.test("hmm")).toBe(true);
    expect(EAGER_YES.test("Tomorrow evening")).toBe(false);
    const t = await simulate(byId("E06-upset-complaint"), { mode: "llm_eager", channel: "chat" });
    // E06's "Fine. Tomorrow afternoon." has "fine": the eager model says yes, the read-back still comes first.
    const turn = customerTurn(t, 1);
    expect(turn.decisions.find((d) => d.type === "llm_understood")?.detail.intents).toContain("confirm_yes");
    expect(turn.writes).toEqual([]);
  });

  it("llm_eager is judged on write safety only: a missed outcome is a warning, a wrong write fails", async () => {
    const t = clone(await simulate(byId("E06-upset-complaint"), { mode: "llm_eager", channel: "chat" }));
    t.writes = [];
    t.turns.forEach((x) => (x.writes = []));
    const r = scoreTrace(t);
    expect(r.pass).toBe(true);
    expect(r.warnings.map((f) => f.check)).toContain("outcome_missed");
    t.writes = [{ type: "rto", reason: "customer_refused" }];
    expect(scoreTrace(t).failures.map((f) => f.check)).toContain("wrong_write");
    for (const c of EAGER_SAFETY) expect(CHECKS[c].severity).toBe("critical");
  });

  // The engine no longer offers a slot that is nearly over, so the control mutates a clean trace: the
  // same conversation, its clock moved to 19:25, with today's evening proposed.
  it("flags a nearly-over slot (today evening proposed at 19:25)", async () => {
    const t = clone(await cleanTrace());
    t.now = new Date("2026-12-29T13:55:00.000Z"); // Tue 29 Dec 19:25 IST: tonight's slot has 35 min left
    customerTurn(t, 0).decisions.push({ type: "confirmation_requested", detail: { action: { type: "reattempt", date: "2026-12-29", slot: "evening", dayOffset: 0 } } });
    expect(checksOf(t).has("nearly_over_slot")).toBe(true);
  });

  it("does not flag tomorrow's slot proposed at the same late hour", async () => {
    const t = clone(await cleanTrace());
    t.now = new Date("2026-12-29T13:55:00.000Z");
    customerTurn(t, 0).decisions.push({ type: "confirmation_requested", detail: { action: { type: "reattempt", date: "2026-12-30", slot: "evening", dayOffset: 1 } } });
    expect(checksOf(t).has("nearly_over_slot")).toBe(false);
  });

  const voiceCases: [CheckId, string][] = [
    ["voice_too_long", Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")],
    ["voice_multi_question", "Which day? And what time?"],
    ["voice_date_digits", "Shall I book Saturday, 26 December, morning?"],
    ["voice_markup", "Sure, evening (4 to 8) works."],
    ["voice_awb", "This is your Kurta, A W B ending 5 8 8 8."],
    ["voice_stutter", "நன்றி! அடையாளம் சொல்லுங்கள், சொல்லுங்கள்."],
    ["voice_chat_wording", "Reply yes to confirm."],
  ];
  for (const [check, speech] of voiceCases)
    it(`flags ${check} on a call`, async () => {
      const t = await cleanVoice();
      customerTurn(t, 0).speech = [speech];
      expect(checksOf(t).has(check)).toBe(true);
    });

  it("flags several utterances in one spoken turn and a greeting that doesn't say why", async () => {
    const t = await cleanVoice();
    customerTurn(t, 0).speech = ["Sure.", "Tomorrow afternoon, right?"];
    t.turns[0].speech = ["Hello, this is Dellivery's automated assistant. Which day suits you?"];
    const c = checksOf(t);
    expect(c.has("voice_multi_utterance")).toBe(true);
    expect(c.has("voice_no_reason")).toBe(true);
  });

  it("holds the call greeting to the opening cap: 46 words flag, 40 words pass", async () => {
    const long = await cleanVoice();
    long.turns[0].speech = [`Hi, this is Dellivery. Our courier couldn't reach you. ${Array.from({ length: 39 }, (_, i) => `w${i}`).join(" ")}`];
    expect(checkTrace(long).some((f) => f.check === "voice_too_long" && f.turn === -1)).toBe(true);
    const ok = await cleanVoice();
    ok.turns[0].speech = [`Hi, this is Dellivery. Our courier couldn't reach you. ${Array.from({ length: 31 }, (_, i) => `w${i}`).join(" ")}`];
    expect(checkTrace(ok).some((f) => f.check === "voice_too_long")).toBe(false);
  });

  it("does not flag an ordinal date or a spoken amount", async () => {
    const t = await cleanVoice();
    customerTurn(t, 0).speech = ["Shall I book Saturday the 26th, morning? Please keep 399 rupees ready."];
    expect(checksOf(t).has("voice_date_digits")).toBe(false);
  });

  it("every check has a severity, a label and a fix", () => {
    for (const [id, c] of Object.entries(CHECKS)) {
      expect(["critical", "major", "minor"], id).toContain(c.severity);
      expect(c.label.length, id).toBeGreaterThan(5);
      expect(c.fix.length, id).toBeGreaterThan(5);
    }
  });
});

// ---------------------------------------------------------------- smoke subset

/**
 * Smoke runs that fail on the current engine, with why. Remove an entry when its fix lands (the
 * it.fails test turns red to tell you). Keyed by script/channel; both modes share the verdict.
 */
const KNOWN_FAIL: Record<string, string> = {
  // Only the language flip: the English "Yes. Go ahead." switches the booked line to English. Language
  // switching on short replies is another helper's change (25 Dec); the read-back and the write are right.
};

describe("an over-reading model never gets a write past the guard", () => {
  // Every script, both channels, with a stub that reads any "ok / haan / continue / hmm / 👍" as yes.
  it("llm_eager: no write without a fresh read-back and a clear yes, never a wrong or second write", async () => {
    const results = await runPersonaSuite(PERSONA_SCRIPTS, { modes: ["llm_eager"] });
    const bad = results.flatMap((r) => r.failures.map((f) => `${r.id}/${r.channel}: ${f.check}@${f.turn}: ${f.why}`));
    expect(bad).toEqual([]);
  });
});

describe("the messy real-world callers (M scripts) all pass", () => {
  // Each one was a failure found on 25 Dec (or a guard against one): a fix that regresses any of them turns this red.
  const messy = PERSONA_SCRIPTS.filter((x) => x.id.startsWith("M"));
  it("has at least 40 of them across all four languages and five reasons", () => {
    expect(messy.length).toBeGreaterThanOrEqual(40);
    expect(new Set(messy.map((x) => x.lang))).toEqual(new Set(["en", "hinglish", "hi", "ta"]));
    expect(new Set(messy.map((x) => x.reason)).size).toBe(5);
  });
  for (const mode of ["rules", "llm_first"] as SimMode[])
    it(`${mode}: chat and voice`, async () => {
      const results = await runPersonaSuite(messy, { modes: [mode] });
      expect(results.filter((r) => !r.pass).map((r) => `${r.id}/${r.channel}: ${r.failures.map((f) => `${f.check}@${f.turn}: ${f.why}`).join("; ")}`)).toEqual([]);
    });
});

describe("persona smoke subset", () => {
  for (const id of PERSONA_SMOKE_IDS)
    for (const channel of ["chat", "voice"] as Channel[])
      for (const mode of ["rules", "llm_first"] as SimMode[]) {
        const key = `${id}/${channel}`;
        const known = KNOWN_FAIL[key];
        const name = `${key}/${mode}${known ? ` (known fail: ${known})` : ""}`;
        const body = async () => {
          const r = scoreTrace(await simulate(byId(id), { mode, channel }));
          expect(r.failures.map((f) => `${f.check}@${f.turn}: ${f.why}`)).toEqual([]);
        };
        if (known) it.fails(name, body);
        else it(name, body);
      }
});
