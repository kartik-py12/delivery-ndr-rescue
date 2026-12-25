// An intent with no details yet ("I need to change the address", "wrong order", "no cash right now")
// must move the conversation to that path and ask for what is missing, in any state, whoever read it.
import { describe, expect, it } from "vitest";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { llmUnderstanding } from "@/lib/agent/llm";
import { makeCtx, makePorts } from "./agent.helpers";
import type { ReasonCode } from "@/lib/tms/types";

const REASONS: ReasonCode[] = ["CUSTOMER_NOT_REACHABLE", "FUTURE_DELIVERY_REQUESTED", "COD_NOT_READY", "ADDRESS_ISSUE"];

async function firstTurn(reason: ReasonCode, text: string, ports = makePorts({ nluMode: "rules" }), lang?: "hinglish" | "en") {
  const ctx = makeCtx(reason, lang ? { preferredLanguage: lang } : {});
  const s = startConversation(ctx);
  const r = await handleCustomerMessage(ctx, s.state, text, ports);
  return { r, ports };
}

describe("address change asked for, no address given yet", () => {
  for (const reason of REASONS) {
    it.each(["Address change karna hai", "I need to change my address", "pata badalna hai", "wrong address hai"])(
      `${reason}: '%s' asks for the new address (rules)`,
      async (text) => {
        const { r, ports } = await firstTurn(reason, text);
        expect(r.state.goal).toBe("address_update");
        expect(r.state.openQuestion).toBe("address");
        expect(ports.writes).toHaveLength(0);
      },
    );
  }

  it("the model's 'new address' reading with no pieces asks for the address (llm_first, the reported bug)", async () => {
    const ports = makePorts({
      nluMode: "llm_first",
      understand: () => llmUnderstanding({ intents: ["provide_address"], language: "hinglish", confidence: 0.85 }),
    });
    const { r } = await firstTurn("CUSTOMER_NOT_REACHABLE", "Address change karna hai", ports, "hinglish");
    expect(r.state.goal).toBe("address_update");
    expect(r.state.openQuestion).toBe("address");
    expect(r.decisions.some((d) => d.type === "unclear")).toBe(false);
  });

  it("asks for the address while a re-attempt read-back is pending, and drops the pending re-attempt", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const ports = makePorts({ nluMode: "rules" });
    const s = startConversation(ctx);
    const a = await handleCustomerMessage(ctx, s.state, "tomorrow evening", ports);
    expect(a.state.phase).toBe("awaiting_confirmation");
    const b = await handleCustomerMessage(ctx, a.state, "actually I need to change the address", ports);
    expect(b.state.goal).toBe("address_update");
    expect(b.state.pending).toBeUndefined();
    expect(ports.writes).toHaveLength(0);
  });

  it("a day and a time still win when the message also names the address in passing", async () => {
    const { r } = await firstTurn("CUSTOMER_NOT_REACHABLE", "same address, tomorrow evening");
    expect(r.state.pending).toMatchObject({ type: "reattempt", slot: "evening" });
  });
});

describe("wrong order, no details", () => {
  it.each(["galat order hai", "this is the wrong order", "maine ye order nahi kiya"])("'%s' starts the return check, no write", async (text) => {
    const { r, ports } = await firstTurn("CUSTOMER_NOT_REACHABLE", text);
    expect(r.state.goal).toBe("rto");
    expect(ports.writes).toHaveLength(0);
  });
});

describe("cash not ready, no details", () => {
  it.each(["abhi paise nahi hai", "I don't have cash right now"])("'%s' offers prepaid or another day, no write", async (text) => {
    const { r, ports } = await firstTurn("CUSTOMER_NOT_REACHABLE", text);
    expect(["prepaid", "reattempt"]).toContain(r.state.goal);
    expect(ports.writes).toHaveLength(0);
  });
});
