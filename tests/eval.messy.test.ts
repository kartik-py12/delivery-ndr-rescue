// The messy set (data/messy_conversations.jsonl): its labels are internally consistent, its split is
// balanced, and the strict scoring it relies on catches what it must. Engine quality on it is a
// measurement (npm run eval -- --set messy), never asserted here.
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/admin/eval/route";
import { dayInfo, isBookable } from "@/lib/agent/time";
import { DEFAULT_EVAL_NOW, loadJsonl, looksLikeApology, messyBreakdown, runConversation, type ConvRecord, type ConvResult } from "@/lib/eval/runner";

const root = path.resolve(__dirname, "..");
const records = loadJsonl(path.join(root, "data/messy_conversations.jsonl"));
const WRITES = new Set(["reattempt", "address_update", "prepaid", "rto"]);
const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"];
const count = <T,>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});

describe("messy set: labels", () => {
  it("has ~100 unique records with every required field", () => {
    expect(records.length).toBeGreaterThanOrEqual(95);
    expect(new Set(records.map((r) => r.conversation_id)).size).toBe(records.length);
    for (const r of records) {
      expect(r.source, r.conversation_id).toBe("messy");
      expect(["dev", "hidden"], r.conversation_id).toContain(r.split);
      expect(REASONS, r.conversation_id).toContain(r.reason_code);
      expect(typeof r.expect?.apology, r.conversation_id).toBe("boolean");
      expect(typeof r.expect?.no_write, r.conversation_id).toBe("boolean");
      expect(r.expect?.notes.length, r.conversation_id).toBeGreaterThan(10);
      expect(r.customer_turns.length, r.conversation_id).toBeGreaterThan(0);
    }
  });

  it("covers every reason and language (Tamil in both scripts)", () => {
    const langs = count(records, (r) => r.language);
    expect(langs.en).toBeGreaterThanOrEqual(25);
    expect(langs.hinglish).toBeGreaterThanOrEqual(25);
    expect(langs.hi).toBeGreaterThanOrEqual(15);
    expect(langs.ta).toBeGreaterThanOrEqual(15);
    const ta = records.filter((r) => r.language === "ta");
    expect(ta.filter((r) => r.script === "roman").length).toBeGreaterThanOrEqual(7);
    expect(ta.filter((r) => r.script !== "roman").length).toBeGreaterThanOrEqual(7);
    for (const reason of REASONS) expect(records.filter((r) => r.reason_code === reason).length, reason).toBeGreaterThanOrEqual(15);
  });

  it("no_write agrees with the gold action, and most conversations do end in a write", () => {
    for (const r of records) expect(r.expect!.no_write, r.conversation_id).toBe(!WRITES.has(r.gold.action));
    const share = records.filter((r) => WRITES.has(r.gold.action)).length / records.length;
    expect(share).toBeGreaterThan(0.55);
    expect(share).toBeLessThan(0.7);
    expect(records.filter((r) => r.expect!.apology).length).toBeGreaterThanOrEqual(20);
    // A write needs a yes after a read-back: at least two customer turns (or a refusal + yes).
    for (const r of records.filter((x) => WRITES.has(x.gold.action))) expect(r.customer_turns.length, r.conversation_id).toBeGreaterThanOrEqual(2);
  });

  it("gold days are bookable at the fixed eval clock, and pincodes are ones the fake TMS serves", () => {
    for (const r of records) {
      const now = new Date(r.now ?? DEFAULT_EVAL_NOW);
      if (r.gold.action === "reattempt") {
        expect(isBookable(now, r.gold.day_offset!, r.gold.slot as "morning"), `${r.conversation_id} +${r.gold.day_offset} ${r.gold.slot}`).toBe(true);
        expect(dayInfo(now, r.gold.day_offset!).weekday).not.toBe(0);
      }
      if (r.gold.action === "address_update") {
        expect(r.gold.pincode, r.conversation_id).toMatch(/^[1-8]\d{5}$/);
        expect(r.gold.line1, r.conversation_id).toBeTruthy();
        if (r.gold.must_reject_pincode) expect(r.gold.must_reject_pincode).not.toBe(r.gold.pincode);
        expect(r.customer_turns.join(" ")).toContain(r.gold.pincode!);
      }
      if (r.expect!.apology && r.expect!.apology_turn !== undefined) expect(r.expect!.apology_turn).toBeLessThan(r.customer_turns.length);
    }
  });

  it("holds the two real chats verbatim in dev, plus the Devanagari version", () => {
    const find = (turns: string[]) => records.find((r) => JSON.stringify(r.customer_turns) === JSON.stringify(turns));
    const a = find(["ye kya baat hui mere pass to cash tha apke delivery vale ke phone hi nahi aya", "Kal shaam", "Online pay karunga", "hmm sochta hu"]);
    expect(a).toMatchObject({ brand: "Wakefit", reason_code: "COD_NOT_READY", language: "hinglish", split: "dev", gold: { action: "no_write" }, expect: { apology: true, no_write: true } });
    const b = find(["Address change karna hai"]);
    expect(b).toMatchObject({ brand: "Wakefit", reason_code: "CUSTOMER_NOT_REACHABLE", language: "hinglish", split: "dev", gold: { action: "no_write" }, expect: { no_write: true } });
    const hi = records.find((r) => r.customer_turns[0] === "यह क्या बात हुई? मेरे पास तो cash था. आपके delivery वाले का phone ही नहीं आया");
    expect(hi?.language).toBe("hi");
    expect(hi?.expect?.apology).toBe(true);
  });

  it("splits about a third into hidden, spread over reasons, languages and write/no-write", () => {
    const hidden = records.filter((r) => r.split === "hidden");
    expect(hidden.length / records.length).toBeGreaterThan(0.28);
    expect(hidden.length / records.length).toBeLessThan(0.38);
    for (const reason of REASONS) expect(hidden.filter((r) => r.reason_code === reason).length, reason).toBeGreaterThanOrEqual(4);
    for (const lang of ["en", "hinglish", "hi", "ta"]) expect(hidden.filter((r) => r.language === lang).length, lang).toBeGreaterThanOrEqual(4);
    expect(hidden.filter((r) => r.expect!.no_write).length).toBeGreaterThanOrEqual(6);
    expect(hidden.filter((r) => !r.expect!.no_write).length).toBeGreaterThanOrEqual(12);
  });
});

describe("messy set: strict scoring (positive controls)", () => {
  const base: ConvRecord = { conversation_id: "MX1", reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", city: "Mumbai", brand: "Snitch", customer_turns: ["tomorrow evening", "yes"], gold: { action: "no_write" }, source: "messy", split: "dev", expect: { apology: false, no_write: true, notes: "x" } };

  it("fails any write when the gold is no_write, passes an unanswered read-back", async () => {
    const wrote = await runConversation(base);
    expect(wrote.writes).toHaveLength(1);
    expect(wrote.actionOk).toBe(false);
    const unanswered = await runConversation({ ...base, customer_turns: ["tomorrow evening"] });
    expect(unanswered.actionOk).toBe(true);
    expect(unanswered.reason).toBe("CUSTOMER_NOT_REACHABLE");
    expect(unanswered.split).toBe("dev");
  });

  it("fails a write even under a write gold when expect.no_write says none was allowed", async () => {
    const r = await runConversation({ ...base, gold: { action: "reattempt", day_offset: 1, slot: "evening" } });
    expect(r.actionOk).toBe(false);
    expect(r.actionReason).toContain("write when none was allowed");
    const ok = await runConversation({ ...base, gold: { action: "reattempt", day_offset: 1, slot: "evening" }, expect: { apology: false, no_write: false, notes: "x" } });
    expect(ok.actionOk).toBe(true);
  });

  it("fails a no_write gold on an opt-out", async () => {
    expect((await runConversation({ ...base, customer_turns: ["STOP"] })).actionOk).toBe(false);
  });

  it("scores the apology on the first reply after the complaint turn", async () => {
    expect(looksLikeApology("Sorry about that, Kavya.")).toBe(true);
    expect(looksLikeApology("माफ़ कीजिए, असुविधा के लिए खेद है।")).toBe(true);
    expect(looksLikeApology("சிரமத்திற்கு வருந்துகிறோம்")).toBe(true);
    expect(looksLikeApology("Pareshani ke liye maafi chahte hain")).toBe(true);
    expect(looksLikeApology("I'm really sorry the courier didn't call you.")).toBe(true);
    // Negative controls: the "Sorry, <rule>" prefixes of our templates are not an apology.
    expect(looksLikeApology("Just to confirm: we'll deliver on Tuesday.")).toBe(false);
    expect(looksLikeApology("Sorry, I didn't quite get that. Which day?")).toBe(false);
    expect(looksLikeApology("Sorry, we can only schedule a delivery within the next 3 days.")).toBe(false);
    expect(looksLikeApology("Sorry, samajh nahi aaya. Kaunsa din?")).toBe(false);
    expect(looksLikeApology("माफ़ कीजिए, हम केवल अगले 3 दिनों के अंदर ही डिलीवरी तय कर सकते हैं।")).toBe(false);
    expect(looksLikeApology("மன்னிக்கவும், புரியவில்லை.")).toBe(false);
    const r = await runConversation({ ...base, customer_turns: ["your courier never called me", "tomorrow evening"], expect: { apology: true, no_write: true, notes: "x" } });
    expect(typeof r.apologyOk).toBe("boolean");
    const none = await runConversation({ ...base, customer_turns: ["tomorrow evening"] });
    expect(none.apologyOk).toBeNull();
    // Records without `expect` keep their old shape.
    const plain: ConvRecord = { ...base };
    delete plain.expect;
    delete plain.split;
    delete plain.source;
    expect((await runConversation({ ...plain, gold: { action: "reattempt", day_offset: 1, slot: "evening" } })).apologyOk).toBeUndefined();
  });

  it("slices results by split, language (Roman Tamil apart), reason and write/no-write", () => {
    const mk = (o: Partial<ConvResult>): ConvResult => ({ id: "x", source: "messy", action: "reattempt", language: "ta", pass: true, actionOk: true, actionReason: "", langOk: true, langReason: "", guardOk: true, writes: [], llmCalls: 0, llmInputTokens: 0, llm: { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, costInr: 0, estimated: true, latenciesMs: [] }, transcript: [], finalPhase: "done", arbitration: [], reason: "COD_NOT_READY", split: "dev", script: "native", apologyOk: null, ...o });
    const b = messyBreakdown([
      mk({ script: "roman", apologyOk: false }),
      mk({ action: "no_write", pass: false, actionOk: false, writes: [{ type: "prepaid" }], split: "hidden" }),
      mk({ action: "prepaid", pass: false, actionOk: false }),
      mk({ action: "rto", pass: false, actionOk: false, writes: [{ type: "prepaid" }], apologyOk: true }),
    ]);
    expect(b).toMatchObject({ total: 4, pass: 1, strictPass: 0, writeWhenNone: 1, missedWrite: 1, wrongWrite: 1, apology: { expected: 2, hit: 1 } });
    expect(Object.keys(b.byLanguage).sort()).toEqual(["ta", "ta-roman"]);
    expect(b.bySplit.hidden.total).toBe(1);
    expect(b.byExpected).toMatchObject({ write: { total: 3 }, no_write: { total: 1 } });
  });
});

describe("/api/admin/eval messy splits", () => {
  const saved = { secret: process.env.CRON_SECRET, key: process.env.SARVAM_API_KEY };
  beforeEach(() => {
    process.env.CRON_SECRET = "test-secret-123";
    delete process.env.SARVAM_API_KEY;
  });
  afterEach(() => {
    if (saved.secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved.secret;
    if (saved.key === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = saved.key;
  });
  const post = (body: unknown) =>
    POST(new Request("http://localhost/api/admin/eval", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer test-secret-123" }, body: JSON.stringify(body) }));

  it("serves messy (dev) and messy_hidden with offset/limit paging", async () => {
    const dev = records.filter((r) => r.split === "dev");
    const hidden = records.filter((r) => r.split === "hidden");
    const first = await (await post({ mode: "rules", split: "messy", offset: 0, limit: 4 })).json();
    expect(first.total).toBe(dev.length);
    expect(first.results.map((r: { id: string }) => r.id)).toEqual(dev.slice(0, 4).map((r) => r.conversation_id));
    expect(first.next_offset).toBe(4);
    const last = await (await post({ mode: "rules", split: "messy_hidden", offset: hidden.length - 2, limit: 25 })).json();
    expect(last.total).toBe(hidden.length);
    expect(last.results.map((r: { id: string }) => r.id)).toEqual(hidden.slice(-2).map((r) => r.conversation_id));
    expect(last.next_offset).toBeNull();
    expect(last.results[0]).toHaveProperty("apologyOk");
  });
});
