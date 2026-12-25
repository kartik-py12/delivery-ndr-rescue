import { connection } from "next/server";
import { dbRegion, dbTimings, sql } from "@/lib/db";
import { listConversations, listRecentEvents } from "@/lib/ops/queries";
import { metrics } from "@/lib/ops/metrics";

async function timed(fn: () => Promise<unknown>): Promise<number> {
  const t = performance.now();
  await fn();
  return Math.round(performance.now() - t);
}
import { createSarvamUnderstander } from "@/lib/agent";
import { safeEqual } from "@/lib/crypto";

// Health check. Reports which dependencies are configured and reachable, never their values.
// ?deep=1 (with the cron secret) also makes one tiny Sarvam call and one Deepgram auth check.
export async function GET(req: Request) {
  await connection();
  const url = new URL(req.url);
  const deep = url.searchParams.get("deep") === "1" && !!process.env.CRON_SECRET && safeEqual(url.searchParams.get("secret") ?? "", process.env.CRON_SECRET);
  const out: Record<string, unknown> = {
    ok: true,
    env: {
      database: !!process.env.DATABASE_URL,
      app_secret: !!process.env.APP_SECRET,
      tms_api_key: !!process.env.TMS_API_KEY || "auto-provisioned",
      sarvam: !!process.env.SARVAM_API_KEY,
      deepgram: !!process.env.DEEPGRAM_API_KEY,
      eval_hooks: process.env.ENABLE_EVAL_HOOKS === "true",
    },
  };
  try {
    const r = await sql<{ n: string }>("SELECT count(*)::text AS n FROM schema_migrations");
    out.database = {
      ok: true,
      migrations: Number(r.rows[0]?.n ?? 0),
      region: dbRegion(),
      functionRegion: process.env.VERCEL_REGION ?? null,
      ...(deep ? await dbTimings() : {}),
    };
    if (deep) {
      // Server time of the console's main reads, measured the same way a page does them.
      out.console = {
        queueMs: await timed(() => listConversations({})),
        needsHumanMs: await timed(() => listConversations({ view: "attention" })),
        metrics30dMs: await timed(() => metrics({ from: new Date(Date.now() - 30 * 86_400_000) })),
        activityMs: await timed(() => listRecentEvents({ limit: 30 })),
      };
    }
  } catch (e) {
    out.ok = false;
    out.database = { ok: false, error: e instanceof Error ? e.message.slice(0, 120) : "error" };
  }
  if (deep && process.env.SARVAM_API_KEY) {
    let usage: unknown = null;
    const t0 = Date.now();
    const u = createSarvamUnderstander({ apiKey: process.env.SARVAM_API_KEY, timeoutMs: 12_000, onUsage: (x) => (usage = x) });
    const r = await u({ reason: "CUSTOMER_NOT_REACHABLE", phase: "awaiting_reply", openQuestion: "slot", lang: "hinglish", maskedText: "kal shaam ko bhej do" });
    out.sarvam = { ok: !!r, ms: Date.now() - t0, intent: r?.intent ?? null, dayOffset: r?.dayOffset ?? null, slot: r?.slot ?? null, usage };
  }
  if (deep && process.env.DEEPGRAM_API_KEY) {
    try {
      const res = await fetch("https://api.deepgram.com/v1/projects", { headers: { authorization: `Token ${process.env.DEEPGRAM_API_KEY}` } });
      out.deepgram = { ok: res.ok, status: res.status };
    } catch (e) {
      out.deepgram = { ok: false, error: e instanceof Error ? e.message : "error" };
    }
  }
  return Response.json(out, { status: out.ok ? 200 : 503 });
}
