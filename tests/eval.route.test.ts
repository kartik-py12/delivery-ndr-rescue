// POST /api/admin/eval: auth and batching, calling the handler directly (rules mode: no LLM, no network).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST, maxDuration } from "@/app/api/admin/eval/route";
import { bearerMatches } from "@/lib/eval/auth";

const req = (body: unknown, auth?: string) =>
  new Request("http://localhost/api/admin/eval", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) });

describe("/api/admin/eval", () => {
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

  it("does not exist when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    expect((await POST(req({ mode: "rules" }, "Bearer anything"))).status).toBe(404);
  });

  it("401s without the right bearer secret", async () => {
    expect((await POST(req({ mode: "rules" }))).status).toBe(401);
    expect((await POST(req({ mode: "rules" }, "Bearer wrong"))).status).toBe(401);
    expect((await POST(req({ mode: "rules" }, "test-secret-123"))).status).toBe(401);
    expect((await POST(req({ mode: "rules" }, "Bearer test-secret-1234"))).status).toBe(401);
  });

  it("rejects a bad body and a batch over 25", async () => {
    expect((await POST(req({ mode: "rules", limit: 26 }, "Bearer test-secret-123"))).status).toBe(400);
    expect((await POST(req({ mode: "bogus" }, "Bearer test-secret-123"))).status).toBe(400);
  });

  it("needs the LLM key for LLM modes", async () => {
    expect((await POST(req({ mode: "llm_first", split: "dev", limit: 1 }, "Bearer test-secret-123"))).status).toBe(503);
  });

  it("runs a batch of the requested split and returns results, usage and the next offset", async () => {
    const res = await POST(req({ mode: "rules", split: "dev", offset: 0, limit: 3 }, "Bearer test-secret-123"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results).toHaveLength(3);
    expect(body.total).toBe(150);
    expect(body.next_offset).toBe(3);
    expect(body.pending_ids).toEqual([]);
    expect(body.usage.calls).toBe(0);
    expect(body.results.every((r: { pass: boolean }) => r.pass)).toBe(true);
    const byIds = await (await POST(req({ mode: "rules", split: "dev", ids: [body.results[1].id] }, "Bearer test-secret-123"))).json();
    expect(byIds.results.map((r: { id: string }) => r.id)).toEqual([body.results[1].id]);
    expect(maxDuration).toBe(60);
  });

  it("compares secrets in constant time on equal-length digests", () => {
    expect(bearerMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(bearerMatches("Bearer s3cret ", "s3cret")).toBe(false);
    expect(bearerMatches(null, "s3cret")).toBe(false);
    expect(bearerMatches("Bearer ", "")).toBe(false);
  });
});
