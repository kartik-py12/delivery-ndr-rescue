// Voice path end to end: the worker's calls (start, turn, end) through the real conversation
// service, Postgres and a mock TMS. Proves a voice "yes" is the same event as a chat "yes":
// one read-back, one TMS write, transcripts tagged channel=voice, retries never double a turn.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setPoolForTests, sql } from "@/lib/db";
import { migrate } from "@/lib/db/migrate";
import { createMockFetch, createMockTms, type MockTms } from "@/mock-tms/server";
import { createTmsClient, setTmsFetchOverride } from "@/lib/tms";
import { startConversation } from "@/lib/conversation/service";
import { voiceEnd, voiceStart, voiceTurn } from "@/lib/voice/agent-api";
import { escalateToVoice } from "@/lib/voice/escalate";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/ndr_test";
let pool: Pool;
let dbOk = true;
let mock: MockTms;
let apiKey: string;

const IST = 5.5 * 3600_000;
function istDay(offset: number) {
  const d = new Date(Date.now() + IST + offset * 86_400_000);
  return { iso: d.toISOString().slice(0, 10), dow: d.getUTCDay() };
}
function pickDay(): { offset: 1 | 2; en: string } {
  return istDay(1).dow !== 0 ? { offset: 1, en: "tomorrow" } : { offset: 2, en: "day after tomorrow" };
}

beforeAll(async () => {
  process.env.APP_SECRET = "test-secret-0123456789abcdef";
  process.env.TMS_BASE_URL = "https://tms.test";
  delete process.env.SARVAM_API_KEY;
  pool = new Pool({ connectionString: URL_ });
  try {
    await pool.query("SELECT 1");
  } catch {
    dbOk = false;
    return;
  }
  setPoolForTests(pool);
  process.env.DATABASE_URL = URL_;
  await migrate(pool);
});

beforeEach(async () => {
  if (!dbOk) return;
  await sql(`TRUNCATE events, messages, conversations, shipments, tms_writes, tms_rate_limit, opt_outs, llm_usage, tms_keys CASCADE`);
  mock = createMockTms({ rngSeed: 11, rateLimitPerMin: 30 });
  apiKey = mock.createTenant({ name: "voice-e2e", seed: [] }).apiKey;
  setTmsFetchOverride(createMockFetch(mock) as never);
});

afterAll(async () => {
  setTmsFetchOverride(undefined);
  setPoolForTests(null);
  await pool?.end();
});

async function newConversation(reason: string, language: string) {
  const ndr = await createTmsClient(apiKey).createSandboxNdr({ reason_code: reason, language, customer_name: "Asha Verma" });
  const s = await startConversation({ awb: ndr.awb, tmsApiKey: apiKey, source: "eval" });
  return { ndr, conversationId: s.conversationId };
}

describe("voice channel end to end", () => {
  it("greets with the AI notice, reschedules on a spoken yes, writes once to the TMS and hangs up", async () => {
    if (!dbOk) return;
    const { ndr, conversationId } = await newConversation("CUSTOMER_NOT_REACHABLE", "en");
    const day = pickDay();

    const start = await voiceStart(conversationId);
    expect(start.ended).toBe(false);
    // One utterance: who, the parcel, why we're calling, the AI and transcript notice, then the question.
    expect(start.greeting).toHaveLength(1);
    const g = start.greeting[0];
    expect(g).toMatch(/^Hi Asha, this is Dellivery calling about your .+\. Our courier couldn't reach you, so let's pick a new time\./);
    expect(g).toMatch(/I'm an automated assistant, and this call is transcribed\. Which day suits you, between (today|tomorrow|\w+day) and \w+day\?$/); // today drops out late in the evening, tomorrow when it is a Sunday
    expect(g.split(/\s+/).length).toBeLessThanOrEqual(42);
    expect(g.match(/\bHi\b/g)).toHaveLength(1); // chat greeting not repeated
    expect(g).not.toMatch(/\b\d{1,2} Dec/);

    const t1 = await voiceTurn({ conversationId, text: `I was out. Deliver ${day.en} evening please`, turnId: "turn-1" });
    expect(t1.ended).toBe(false);
    expect(t1.replies.join(" ")).not.toMatch(/[✅👋🙏]/);
    expect(mock.shipment(apiKey, ndr.awb)?.next_attempt).toBeNull(); // read-back first, no write yet

    const t2 = await voiceTurn({ conversationId, text: "Yes, that's right", turnId: "turn-2" });
    expect(t2.ended).toBe(true);
    expect(t2.status).toBe("resolved");
    expect(t2.replies).toHaveLength(1); // the booked line and the goodbye in one breath
    expect(t2.replies[0]).toMatch(/^All done! We'll bring your .+ in the evening between four and eight\./);
    expect(t2.replies[0]).toMatch(/Thank you for your time\. Goodbye!$/);
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.next_attempt).toEqual({ date: istDay(day.offset).iso, slot: "evening" });
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);

    // The worker's retry of the last turn replays it instead of running "yes" again.
    const retry = await voiceTurn({ conversationId, text: "Yes, that's right", turnId: "turn-2" });
    expect(retry.deduped).toBe(true);
    expect(retry.replies).toEqual(t2.replies);
    expect(mock.shipment(apiKey, ndr.awb)!.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);

    await voiceEnd({ conversationId, durationSec: 42, reason: "resolved", turns: 2 });

    const inbound = await sql<{ meta: { channel: string } }>(`SELECT meta FROM messages WHERE conversation_id = $1 AND direction = 'in' ORDER BY id`, [conversationId]);
    expect(inbound.rows).toHaveLength(2);
    expect(inbound.rows.every((r) => r.meta.channel === "voice")).toBe(true);
    const types = (await sql<{ type: string }>(`SELECT type FROM events WHERE conversation_id = $1 ORDER BY id`, [conversationId])).rows.map((r) => r.type);
    expect(types).toEqual(expect.arrayContaining(["voice_call_answered", "voice_turn", "tms_write", "resolved", "voice_call_ended"]));
    // The timeline carries no customer words from the voice turns.
    const payloads = (await sql<{ payload: unknown }>(`SELECT payload FROM events WHERE conversation_id = $1 AND type LIKE 'voice_%'`, [conversationId])).rows;
    expect(JSON.stringify(payloads)).not.toMatch(/evening please|that's right/);
  });

  // Day first, then time, then a spoken yes: one TMS write, in Hinglish and in Tamil.
  it.each([
    { lang: "hinglish", day: ["kal", "parso"], slot: "shaam ko", yes: "haan theek hai", script: /[a-z]/i },
    { lang: "ta", day: ["நாளை", "நாளை மறுநாள்"], slot: "மாலை", yes: "ஆமா சரி", script: /[\u0B80-\u0BFF]/ },
  ])("books a slot by voice in $lang one question at a time, with exactly one TMS write", async ({ lang, day, slot, yes, script }) => {
    if (!dbOk) return;
    const { ndr, conversationId } = await newConversation("CUSTOMER_NOT_REACHABLE", lang);
    const d = pickDay();
    const start = await voiceStart(conversationId);
    expect(start.greeting).toHaveLength(1);
    expect(start.greeting[0]).toMatch(script);
    expect(start.greeting[0]).not.toMatch(/\d\s*(se|முதல்)\s*\d/); // no clock times read out

    const t1 = await voiceTurn({ conversationId, text: day[d.offset - 1], turnId: `${lang}-1` });
    expect(t1.replies.join(" ")).toMatch(lang === "ta" ? /காலை, மதியம் அல்லது மாலை/ : /subah, dopahar mein ya shaam ko\?/);
    const t2 = await voiceTurn({ conversationId, text: slot, turnId: `${lang}-2` });
    expect(mock.shipment(apiKey, ndr.awb)?.next_attempt).toBeNull(); // read back first
    expect(t2.ended).toBe(false);
    const t3 = await voiceTurn({ conversationId, text: yes, turnId: `${lang}-3` });
    expect(t3.status).toBe("resolved");
    const sh = mock.shipment(apiKey, ndr.awb)!;
    expect(sh.next_attempt).toEqual({ date: istDay(d.offset).iso, slot: "evening" });
    expect(sh.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  // Kartik said "please speak in Hindi" over the booked line and got nothing (25 Dec, 19:31). The worker
  // now listens a few seconds after the last line; those turns reach a resolved conversation.
  it("answers turns after the booking (language switch, repeat, thanks) without writing again", async () => {
    if (!dbOk) return;
    const { ndr, conversationId } = await newConversation("CUSTOMER_NOT_REACHABLE", "en");
    const day = pickDay();
    await voiceStart(conversationId);
    await voiceTurn({ conversationId, text: `Deliver ${day.en} evening please`, turnId: "a-1" });
    const booked = await voiceTurn({ conversationId, text: "Yes. Go ahead.", turnId: "a-2" });
    expect(booked.status).toBe("resolved");
    expect(booked.language).toBe("en");

    const hindi = await voiceTurn({ conversationId, text: "please speak in Hindi", turnId: "a-3" });
    expect(hindi.status).toBe("resolved");
    expect(hindi.ended).toBe(true);
    expect(hindi.language).toBe("hinglish");
    expect(hindi.replies).toHaveLength(1);
    expect(hindi.replies[0]).toMatch(/Hindi mein/);
    expect(hindi.replies[0]).toMatch(/shaam/i);

    const again = await voiceTurn({ conversationId, text: "kab aayega?", turnId: "a-4" });
    expect(again.status).toBe("resolved");
    expect(again.replies[0]).toMatch(/shaam/i);
    const thanks = await voiceTurn({ conversationId, text: "thank you", turnId: "a-5" });
    expect(thanks.status).toBe("resolved");
    expect(thanks.ended).toBe(true);

    expect(mock.shipment(apiKey, ndr.awb)!.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    expect((await sql(`SELECT 1 FROM tms_writes WHERE awb = $1`, [ndr.awb])).rowCount).toBe(1);
  });

  it("speaks Hindi replies in Devanagari with rupees read out", async () => {
    if (!dbOk) return;
    const { conversationId } = await newConversation("COD_NOT_READY", "hi");
    const start = await voiceStart(conversationId);
    expect(start.language).toBe("hi");
    expect(start.greeting[0]).toMatch(/[\u0900-\u097F]/);
    expect(start.greeting.join(" ")).not.toContain("₹");
  });

  it("a finished conversation answers the call with a goodbye", async () => {
    if (!dbOk) return;
    const { conversationId } = await newConversation("CUSTOMER_NOT_REACHABLE", "en");
    await voiceTurn({ conversationId, text: "STOP", turnId: "s1" });
    const start = await voiceStart(conversationId);
    expect(start.ended).toBe(true);
    expect(start.greeting).toEqual([]); // opted out: nothing is said
  });

  it("offers the call in chat once, and never to an opted-out customer", async () => {
    if (!dbOk) return;
    const env = { NEXT_PUBLIC_VOICE_ENABLED: "true", LIVEKIT_URL: "wss://x.livekit.cloud", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s", PUBLIC_APP_URL: "https://ndr.example" };
    const a = await newConversation("CUSTOMER_NOT_REACHABLE", "ta");
    const r = await escalateToVoice(a.conversationId, env);
    expect(r.offered).toBe(true);
    expect((await escalateToVoice(a.conversationId, env)).offered).toBe(false);
    const offer = await sql<{ text: string }>(`SELECT text FROM messages WHERE conversation_id = $1 AND meta ? 'voice_offer'`, [a.conversationId]);
    expect(offer.rows).toHaveLength(1);
    expect(offer.rows[0].text).toMatch(/[\u0B80-\u0BFF]/);
    // The call opening skips the offer and re-asks the real question.
    const start = await voiceStart(a.conversationId);
    expect(start.greeting.join(" ")).not.toContain("/call/");

    const b = await newConversation("CUSTOMER_NOT_REACHABLE", "en");
    await voiceTurn({ conversationId: b.conversationId, text: "STOP", turnId: "x" });
    expect(await escalateToVoice(b.conversationId, env)).toEqual({ offered: false, reason: "not_callable" });
  });
});
