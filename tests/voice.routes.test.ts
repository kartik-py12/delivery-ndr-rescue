import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- fakes: a tiny in-memory stand-in for the tables the voice routes touch ----

interface Msg {
  id: number;
  conversation_id: string;
  direction: string;
  author: string;
  text: string;
  meta: Record<string, unknown>;
}
const db = {
  conv: { id: "cv_test", tms_key_id: "t1", awb: "AWB1", status: "active", language: "en", brand: "Snitch", takeover_by: null as string | null, customer_name: "Priya Sharma", items: [{ name: "Tee" }] },
  messages: [] as Msg[],
  events: [] as { type: string; payload: Record<string, unknown> }[],
};

const sqlMock = vi.fn(async (text: string, params: unknown[] = []) => {
  const q = text.replace(/\s+/g, " ").trim();
  if (q.startsWith("SELECT c.id, c.tms_key_id, c.awb, CASE WHEN c.status")) return { rows: params[0] === db.conv.id ? [db.conv] : [], rowCount: 1 };
  if (q.startsWith("SELECT max(id)")) return { rows: [{ max: db.messages.length ? String(Math.max(...db.messages.map((m) => m.id))) : null }], rowCount: 1 };
  if (q.startsWith("SELECT payload FROM events")) {
    const hit = [...db.events].reverse().find((e) => e.type === "voice_turn" && e.payload.turn_id === params[1]);
    return { rows: hit ? [{ payload: hit.payload }] : [], rowCount: hit ? 1 : 0 };
  }
  if (q.startsWith("SELECT text FROM messages WHERE conversation_id = $1 AND direction = 'out' AND author = 'bot' AND id >")) {
    const [, from, to] = params as [string, number, number];
    const rows = db.messages.filter((m) => m.direction === "out" && m.author === "bot" && m.id > from && m.id <= to).map((m) => ({ text: m.text }));
    return { rows, rowCount: rows.length };
  }
  if (q.startsWith("INSERT INTO events")) {
    db.events.push({ type: String(params[3]), payload: JSON.parse(String(params[4])) });
    return { rows: [], rowCount: 1 };
  }
  throw new Error(`unexpected query in test: ${q.slice(0, 80)}`);
});

vi.mock("@/lib/db", () => ({
  sql: (text: string, params?: unknown[]) => sqlMock(text, params),
  getPool: () => ({ connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }) }),
  withAdvisoryLock: async <T>(_key: string, fn: () => Promise<T>) => fn(),
}));

const handleInbound = vi.fn(async (conversationId: string, text: string) => {
  const nextId = () => (db.messages.at(-1)?.id ?? 0) + 1;
  db.messages.push({ id: nextId(), conversation_id: conversationId, direction: "in", author: "customer", text, meta: { channel: "voice" } });
  const reply = "Done! ✅ Your Tee is scheduled for delivery on Tuesday, 29 Dec (tomorrow). Please keep ₹649 ready.";
  db.messages.push({ id: nextId(), conversation_id: conversationId, direction: "out", author: "bot", text: reply, meta: {} });
  db.conv.status = "resolved";
  return { messages: [{ text: reply }] };
});

vi.mock("@/lib/conversation/service", () => {
  class ServiceError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { handleInbound: (...a: [string, string]) => handleInbound(...a), ServiceError };
});

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const SECRET = "test-voice-secret-0123456789";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

beforeEach(() => {
  db.conv.status = "active";
  db.conv.takeover_by = null;
  db.messages = [];
  db.events = [];
  handleInbound.mockClear();
  vi.stubEnv("VOICE_AGENT_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/voice/turn", () => {
  it("rejects a request without the worker's bearer secret", async () => {
    const { POST } = await import("@/app/api/voice/turn/route");
    const none = await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes" }));
    expect(none.status).toBe(401);
    const wrong = await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes" }, { authorization: "Bearer not-the-secret-at-all" }));
    expect(wrong.status).toBe(401);
    expect(handleInbound).not.toHaveBeenCalled();
  });

  it("refuses everything when VOICE_AGENT_SECRET is unset, even a matching empty header", async () => {
    vi.stubEnv("VOICE_AGENT_SECRET", "");
    const { POST } = await import("@/app/api/voice/turn/route");
    const res = await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes" }, { authorization: "Bearer " }));
    expect(res.status).toBe(401);
    expect(handleInbound).not.toHaveBeenCalled();
  });

  it("runs the turn through the chat state machine on the voice channel and returns speakable replies", async () => {
    const { POST } = await import("@/app/api/voice/turn/route");
    const res = await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes", turnId: "t-1" }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { replies: string[]; written: string[]; ended: boolean; status: string };
    expect(handleInbound).toHaveBeenCalledTimes(1);
    expect(handleInbound.mock.calls[0][0]).toBe("cv_test");
    expect(handleInbound.mock.calls[0][1]).toBe("yes");
    expect(handleInbound.mock.calls[0]).toContainEqual(expect.objectContaining({ channel: "voice" }));
    expect(body.ended).toBe(true);
    expect(body.status).toBe("resolved");
    // One utterance per turn: the booked line and the goodbye with no gap between them.
    expect(body.replies).toHaveLength(1);
    expect(body.replies[0]).toContain("649 rupees");
    expect(body.replies[0]).not.toMatch(/[✅₹]/);
    expect(body.replies[0]).toMatch(/ Thank you for your time\. Goodbye!$/);
    expect(body.written[0]).toContain("₹649");
  });

  it("a retried turn id runs once and replays the first run's replies", async () => {
    const { POST } = await import("@/app/api/voice/turn/route");
    const auth = { authorization: `Bearer ${SECRET}` };
    const first = (await (await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes", turnId: "t-9" }, auth))).json()) as { replies: string[]; deduped: boolean };
    const again = (await (await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "yes", turnId: "t-9" }, auth))).json()) as { replies: string[]; deduped: boolean };
    expect(handleInbound).toHaveBeenCalledTimes(1);
    expect(first.deduped).toBe(false);
    expect(again.deduped).toBe(true);
    expect(again.replies).toEqual(first.replies);
  });

  it("an empty transcript doesn't reach the agent", async () => {
    const { POST } = await import("@/app/api/voice/turn/route");
    const res = await POST(post("/api/voice/turn", { conversationId: "cv_test", text: "   " }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(handleInbound).not.toHaveBeenCalled();
    expect(((await res.json()) as { replies: string[] }).replies).toEqual([]);
  });

  it("rejects a malformed body", async () => {
    const { POST } = await import("@/app/api/voice/turn/route");
    const res = await POST(post("/api/voice/turn", { text: "yes" }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/voice/session", () => {
  it("answers 503 voice_unconfigured when LiveKit env is missing", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    vi.stubEnv("LIVEKIT_API_KEY", "");
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    const { POST } = await import("@/app/api/voice/session/route");
    const res = await POST(post("/api/voice/session", { token: "abcdefghijklmnop" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "voice_unconfigured" });
    expect(sqlMock).not.toHaveBeenCalledWith(expect.stringContaining("channel_token"), expect.anything());
  });
});

describe("agent-only endpoints", () => {
  it("/api/voice/start and /api/voice/end need the bearer secret too", async () => {
    const start = await import("@/app/api/voice/start/route");
    const end = await import("@/app/api/voice/end/route");
    expect((await start.POST(post("/api/voice/start", { conversationId: "cv_test" }))).status).toBe(401);
    expect((await end.POST(post("/api/voice/end", { conversationId: "cv_test", durationSec: 3, reason: "hangup" }))).status).toBe(401);
  });

  it("/api/voice/end records the call on the timeline", async () => {
    const end = await import("@/app/api/voice/end/route");
    const res = await end.POST(post("/api/voice/end", { conversationId: "cv_test", durationSec: 61.4, reason: "customer_hung_up", turns: 4 }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(db.events.at(-1)).toEqual({ type: "voice_call_ended", payload: { duration_sec: 61, reason: "customer_hung_up", turns: 4 } });
  });
});
