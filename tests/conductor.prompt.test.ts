// The conductor's system prompt: what the model is told about the call, the shipment, the exact
// bookable options, the stage, the style and the output format. No network.
import { describe, expect, it } from "vitest";
import { resolveBrandConfig } from "@/lib/brands/config";
import { buildConverseMessages, buildSystemPrompt, FEW_SHOTS } from "@/lib/agent/conductor/prompt";
import { estimateTokens } from "@/lib/agent/llm";
import { startConversation } from "@/lib/agent/engine";
import type { AgentState } from "@/lib/agent/types";
import { MON_10 } from "./agent.helpers";
import { fakeBookable, wakefitCtx } from "./conductor.helpers";

function prompt(over: Parameters<typeof wakefitCtx>[0] = {}, stateOver: Partial<AgentState> = {}, pendingText: string | null = null) {
  const ctx = wakefitCtx(over);
  const state = { ...startConversation(ctx).state, ...stateOver };
  return buildSystemPrompt({ ctx, state, bookable: fakeBookable(ctx), remark: ctx.courierRemark, pendingText });
}

describe("conductor system prompt: facts", () => {
  it("says why we are calling in plain words, with the courier's note", () => {
    const p = prompt();
    expect(p).toContain("couldn't reach you");
    expect(p).toContain("Customer not answering calls");
  });

  it("carries the shipment: item, brand, cash amount, AWB tail and city; never the name, street or pincode", () => {
    const p = prompt();
    expect(p).toContain("Kurta");
    expect(p).toContain("Wakefit");
    expect(p).toContain("₹399");
    expect(p).toContain("44A5");
    expect(p).toContain("Mumbai");
    expect(p).not.toMatch(/Kavya|Sharma/);
    expect(p).not.toContain("Civil Lines");
    expect(p).not.toContain("400013");
  });

  it("a prepaid order has nothing to pay at the door", () => {
    const p = prompt({ codAmount: 0 });
    expect(p).not.toContain("₹0");
    expect(p).toMatch(/already paid|nothing to pay/i);
  });

  it("lists exactly the bookable days with ISO dates and slots, and why other days are not possible", () => {
    const p = prompt();
    // Fri 25 Dec 21:46: today is over, Sat 26 and Mon 28 are open, Sun 27 is off, the window ends Mon 28.
    expect(p).toContain("2026-12-26 = Saturday, 26 Dec (tomorrow): morning, afternoon, evening");
    expect(p).toContain("2026-12-28 = Monday, 28 Dec: morning, afternoon, evening");
    expect(p).not.toContain("2026-12-27 =");
    expect(p).not.toContain("2026-12-25 =");
    expect(p).toMatch(/No deliveries on Sunday \(Sunday, 27 Dec\)/);
    expect(p).toMatch(/at most 3 days ahead/);
    expect(p).toMatch(/nothing after Monday, 28 Dec/);
    expect(p).toMatch(/today's slots are over/i);
    expect(p).toMatch(/morning = till 12 noon, afternoon = 12-4 PM, evening = 4-8 PM/);
  });

  it("names today's passed slots only when some are still open", () => {
    const p = prompt({ now: new Date("2026-12-28T07:30:00.000Z") }); // Mon 13:00 IST
    expect(p).toMatch(/Today's morning is over/);
    expect(p).not.toMatch(/today's slots are over/i);
  });

  it("a brand with a shorter window or fewer slots says so", () => {
    const p = prompt({ now: MON_10, brandConfig: resolveBrandConfig("Wakefit", { reattemptWindowDays: 1, allowedSlots: ["morning", "evening"] }) });
    expect(p).toMatch(/at most 1 day ahead/);
    expect(p).toMatch(/Wakefit delivers only in the morning and evening/);
    const bookable = p.split("\n").filter((l) => /^- \d{4}-\d{2}-\d{2} = /.test(l));
    expect(bookable.length).toBeGreaterThan(0);
    for (const l of bookable) expect(l).not.toContain("afternoon");
  });

  it("offers only the brand's allowed actions", () => {
    const p = prompt({ brandConfig: resolveBrandConfig("Wakefit", { allowedActions: { reattempt: true, address_update: true, prepaid: false, rto: false } }) });
    expect(p).not.toContain("propose_prepaid");
    expect(p).not.toContain("propose_return");
    expect(p).toContain("propose_reattempt");
    expect(p).toContain("propose_address");
  });
});

describe("conductor system prompt: stage", () => {
  it("says it is the first reply after the opening", () => {
    expect(prompt()).toMatch(/first reply to your opening/i);
  });

  it("a live read-back invites a confirm on a clear yes; a stale one asks to read back again", () => {
    const pending = { type: "reattempt" as const, date: "2026-12-26", slot: "evening" as const, dayOffset: 1 };
    const live = prompt({}, { phase: "awaiting_confirmation", pending, readBackLive: true }, "re-attempt on Saturday, 26 Dec (2026-12-26), evening");
    expect(live).toContain("re-attempt on Saturday, 26 Dec (2026-12-26), evening");
    expect(live).toMatch(/read-back is LIVE/);
    const stale = prompt({}, { phase: "awaiting_confirmation", pending, readBackLive: false }, "re-attempt on Saturday, 26 Dec (2026-12-26), evening");
    expect(stale).toMatch(/NOT live/);
  });

  it("after the write it only answers and hands off any change", () => {
    const p = prompt({}, { phase: "done", writeDone: true, outcome: "reattempt" });
    expect(p).toMatch(/already done: reattempt/i);
    expect(p).toMatch(/handoff/);
  });
});

describe("conductor system prompt: style, language, format", () => {
  it("voice and chat get different style rules", () => {
    const voice = prompt({ channel: "voice" });
    const chat = prompt({ channel: "chat" });
    expect(voice).toMatch(/phone call/);
    expect(voice).toMatch(/no emoji/i);
    expect(voice).toMatch(/Saturday the 26th/);
    expect(chat).toMatch(/WhatsApp/);
    expect(chat).not.toMatch(/phone call/);
  });

  it("states the language and script rules", () => {
    const p = prompt();
    expect(p).toMatch(/Hindi is written in Devanagari/);
    expect(p).toMatch(/Hinglish.*Roman/);
    expect(p).toMatch(/Tamil in Tamil script/);
  });

  it("states the language code chose for this turn, and that noise doesn't change it", () => {
    const p = prompt();
    expect(p).toMatch(/THIS TURN reply in English/);
    expect(p).toMatch(/misheard line in another language/);
  });

  it("a brand limited to English says so", () => {
    expect(prompt({ brandConfig: resolveBrandConfig("Wakefit", { languages: ["en"] }) })).toMatch(/This brand uses only English/);
  });

  it("asks for JSON with reply, language and one action", () => {
    const p = prompt();
    expect(p).toContain('{"reply"');
    for (const k of ["none", "propose_reattempt", "confirm", "handoff", "opt_out", "close"]) expect(p).toContain(k);
  });

  it("is honest about being automated and bans promises", () => {
    const p = prompt();
    expect(p).toMatch(/automated/);
    expect(p).toMatch(/never claim to be human/i);
    expect(p).toMatch(/refunds?, discounts?/);
  });

  // Kartik (25 Dec): reply quality over cost. The cap still keeps latency in check on calls.
  it("stays within the token budget", () => {
    for (const channel of ["chat", "voice"] as const) {
      const p = prompt({ channel });
      expect(estimateTokens(p)).toBeLessThan(2600);
    }
  });

  it("an ASAP or 'just deliver it' with no time is proposed as the earliest slot, not asked again", () => {
    expect(prompt()).toMatch(/EARLIEST bookable slot: propose it at once/);
  });

  it("never invents placeholders; the address is 'your address'", () => {
    const p = prompt();
    expect(p).not.toMatch(/Placeholders \(<NAME_1>, <ADDR_1>/);
    expect(p).toMatch(/your address/);
  });
});

describe("conductor few-shots", () => {
  const text = FEW_SHOTS.map((s) => s.lines.join("\n")).join("\n");
  it("cover English, Hindi in Devanagari, Hinglish and Tamil", () => {
    const langs = new Set(FEW_SHOTS.map((s) => s.lang));
    for (const l of ["en", "hi", "hinglish", "ta"]) expect(langs.has(l as never)).toBe(true);
    expect(text).toMatch(/[\u0900-\u097F]/);
    expect(text).toMatch(/[\u0B80-\u0BFF]/);
  });

  it("include Kartik's two calls done right", () => {
    // Call 1: out of town, Sunday wish, neighbour, and the German STT noise that must not book.
    expect(text).toMatch(/out of town/i);
    expect(text).toMatch(/Ja, alles gut/);
    const noise = FEW_SHOTS.flatMap((s) => s.lines).findIndex((l) => l.includes("Ja, alles gut"));
    const after = FEW_SHOTS.flatMap((s) => s.lines)[noise + 1];
    expect(after).not.toContain('"confirm"');
    expect(after).toContain("propose_reattempt");
    // Call 2: "why are you coming?" is answered with the reason, in Hindi.
    expect(text).toMatch(/क्यों/);
  });

  it("every example answer is valid JSON in the output format", () => {
    for (const line of FEW_SHOTS.flatMap((s) => s.lines).filter((l) => l.startsWith("→ "))) {
      const j = JSON.parse(line.slice(2));
      expect(typeof j.reply).toBe("string");
      expect(["en", "hi", "hinglish", "ta"]).toContain(j.language);
      expect(typeof j.action.kind).toBe("string");
    }
  });

  it("voice examples carry no emoji", () => {
    for (const s of FEW_SHOTS.filter((x) => x.channel === "voice")) expect(s.lines.join(" ")).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("conductor messages", () => {
  it("maps history to roles, merges same-role neighbours and ends on the customer's message", () => {
    const m = buildConverseMessages(
      [
        { from: "agent", text: "Hi, this is Dellivery." },
        { from: "agent", text: "Which day suits you?" },
        { from: "customer", text: "why?" },
        { from: "agent", text: "Our courier couldn't reach you." },
      ],
      "tomorrow evening",
    );
    expect(m).toEqual([
      { role: "assistant", content: "Hi, this is Dellivery.\nWhich day suits you?" },
      { role: "user", content: "why?" },
      { role: "assistant", content: "Our courier couldn't reach you." },
      { role: "user", content: "tomorrow evening" },
    ]);
  });

  it("keeps only the last 24 lines", () => {
    const hist = Array.from({ length: 40 }, (_, i) => ({ from: (i % 2 ? "customer" : "agent") as "customer" | "agent", text: `m${i}` }));
    const m = buildConverseMessages(hist, "now");
    expect(m.map((x) => x.content).join(" ")).not.toContain("m15");
    expect(m.map((x) => x.content).join(" ")).toContain("m16");
    expect(m[m.length - 1]).toEqual({ role: "user", content: "m39\nnow" });
  });
});
