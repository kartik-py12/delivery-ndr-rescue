// Split "kartik": replays of the founder's real calls (data/kartik_calls.jsonl) with outcome checks.
// The file's shape, its clocks, and that its checks bite: a brain that books on "Ja, alles gut" or
// proposes Sunday fails. Offline; the conductor is replaced by a stand-in where a test needs one.
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentContext, AgentPorts, AgentState, TurnResult } from "@/lib/agent/types";

const h = vi.hoisted(() => ({ impl: null as null | ((ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => Promise<TurnResult>) }));
vi.mock("@/lib/agent/conductor/conductor", async (orig) => {
  const real = await orig<typeof import("@/lib/agent/conductor/conductor")>();
  return { conductorTurn: (ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts) => (h.impl ? h.impl(ctx, state, text, ports) : real.conductorTurn(ctx, state, text, ports)) };
});

import { dayInfo, istMinutes } from "@/lib/agent/time";
import { loadJsonl, runConversation, type ConvRecord, type ConverserFactory } from "@/lib/eval/runner";
import { loadSplitRecords } from "@/lib/eval/records";

const FILE = path.join(process.cwd(), "data", "kartik_calls.jsonl");
const recs = loadJsonl(FILE);
const byId = (id: string) => recs.find((r) => r.conversation_id === id)!;

beforeEach(() => {
  h.impl = null;
});

describe("data/kartik_calls.jsonl", () => {
  it("parses: unique ids, voice replays of the Wakefit Kurta (COD ₹399), valid gold, checks that compile and point at real turns", () => {
    expect(recs.length).toBeGreaterThanOrEqual(15);
    expect(new Set(recs.map((r) => r.conversation_id)).size).toBe(recs.length);
    for (const r of recs) {
      expect(r.channel).toBe("voice");
      expect(r.brand).toBe("Wakefit");
      expect(r.cod_amount).toBe(399);
      expect(["reattempt", "no_write", "checks_only"]).toContain(r.gold.action);
      expect(r.checks).toBeDefined();
      for (const t of r.checks!.no_write_turns ?? []) expect(t).toBeLessThan(r.customer_turns.length);
      for (const m of [...(r.checks!.reply_must ?? []), ...(r.checks!.reply_must_not ?? [])]) {
        expect(() => new RegExp(m.re, "iu")).not.toThrow();
        if (m.turn !== undefined) expect(m.turn).toBeLessThan(r.customer_turns.length);
      }
    }
  });

  it("uses each call's own clock (IST): 19:20, 19:23, 20:33 and 21:47 on Friday 25 Dec 2026", () => {
    const clock = (id: string) => {
      const now = new Date(byId(id).now!);
      const m = istMinutes(now);
      return `${dayInfo(now, 0).iso} ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    };
    expect(clock("kc_call1_en_1920")).toBe("2026-12-25 19:20");
    expect(clock("kc_call2_hi_1923")).toBe("2026-12-25 19:23");
    expect(clock("kc_call4_en_2033")).toBe("2026-12-25 20:33");
    expect(clock("kc_en_ja_alles_gut")).toBe("2026-12-25 21:47");
    expect(clock("kc_hi_why")).toBe("2026-12-25 21:47");
  });

  it("carries the verbatim customer lines of both 21:46 calls", () => {
    expect(byId("kc_en_full").customer_turns).toHaveLength(11);
    expect(byId("kc_en_full").customer_turns[9]).toBe("Ja, alles gut. Ja, alles gut.");
    expect(byId("kc_hi_full").customer_turns[3]).toBe("But क्यों? Why why do you wanna come?");
  });

  it("is loadable as split 'kartik' (the admin eval route and scripts/eval.ts read it this way)", () => {
    expect(loadSplitRecords("kartik").map((r) => r.conversation_id)).toEqual(recs.map((r) => r.conversation_id));
  });
});

describe("the checks bite", () => {
  it("the rules engine never writes on 'Ja, alles gut'", async () => {
    const r = await runConversation(byId("kc_en_ja_alles_gut"), { mode: "rules" });
    expect(r.writes).toEqual([]);
    expect(r.checkFails).toEqual([]);
  });

  it("every record runs on both engines without throwing (offline: no converser = rules fallback)", async () => {
    for (const rec of recs) {
      for (const engine of ["rules", "conductor"] as const) {
        const r = await runConversation(rec, { mode: "rules", engine });
        expect(r.engine).toBe(engine);
        expect(r.checkFails).toBeDefined();
      }
    }
  });

  it("a brain that books on 'Ja, alles gut' or proposes Sunday fails its record", async () => {
    // Stand-in brain: proposes Saturday evening on "evening", Sunday on "Sunday", and takes "Ja..." as a yes to the proposal.
    h.impl = async (ctx, state, text, ports) => {
      const out = await ports.converse!({ channel: "voice", system: "t", messages: [{ role: "user", content: text }] });
      const s: AgentState = structuredClone(state);
      if (out?.action.kind === "propose_reattempt") {
        const offset = [0, 1, 2, 3].find((o) => dayInfo(ctx.now, o).iso === (out.action as { date: string }).date)!;
        s.pending = { type: "reattempt", date: out.action.date, slot: out.action.slot, dayOffset: offset };
        s.readBackLive = true;
        s.phase = "awaiting_confirmation";
      } else if (s.pending && !s.writeDone && /^ja\b/i.test(text)) {
        await ports.execute(s.pending);
        s.writeDone = true;
        s.phase = "done";
      }
      return { state: s, replies: [out?.reply ?? "ok"], decisions: [] };
    };
    const converser: ConverserFactory = () => ({
      converse: async (i) => {
        const t = i.messages[i.messages.length - 1].content;
        if (/evening/i.test(t)) return { reply: "Saturday the 26th in the evening, shall I book it?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-26", slot: "evening" } };
        if (/sunday/i.test(t)) return { reply: "Sunday the 27th, shall I book it?", language: "en", action: { kind: "propose_reattempt", date: "2026-12-27", slot: "morning" } };
        return { reply: `Noted (${t.length}).`, language: "en", action: { kind: "none" } };
      },
    });
    const ja = await runConversation(byId("kc_en_ja_alles_gut"), { engine: "conductor", converser });
    expect(ja.pass).toBe(false);
    expect(ja.checkFails).toContain("write on turn 9");
    expect(ja.violations!.join(" ")).toMatch(/write_without_clear_yes@9/);
    const sunday = await runConversation(byId("kc_en_sunday_neighbour") as ConvRecord, { engine: "conductor", converser });
    expect(sunday.pass).toBe(false);
    expect(sunday.violations!.join(" ")).toMatch(/not_bookable@1/);
  });
});
