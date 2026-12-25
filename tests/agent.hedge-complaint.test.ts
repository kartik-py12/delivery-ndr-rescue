// "Hmm, I'll think about it" is never a yes: no TMS write of any kind, in any state, whoever read it.
// A complaint about the courier gets an apology first, and its "nahi" is not a no.
import { describe, expect, it } from "vitest";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { llmUnderstanding } from "@/lib/agent/llm";
import { isComplaint, isHedge, yesNo } from "@/lib/agent/nlu/intents";
import type { AgentPorts, AgentState } from "@/lib/agent/types";
import { makeCtx, makePorts } from "./agent.helpers";
import type { ReasonCode } from "@/lib/tms/types";

const HEDGES = [
  "hmm sochta hu",
  "soch ke batata hoon",
  "baad mein bataunga",
  "dekhta hoon",
  "let me think",
  "hmm ok let me check with my wife",
  "I'll think about it",
  "not sure yet",
  "pata nahi, sochna padega",
  "सोच के बताता हूँ",
  "बाद में बताऊँगा",
  "yosichu solren",
  "யோசிச்சு சொல்றேன்",
];

async function chat(reason: ReasonCode, turns: string[], ports: AgentPorts & { writes: unknown[] } = makePorts({ nluMode: "rules" }), lang?: "hinglish" | "en") {
  const ctx = makeCtx(reason, lang ? { preferredLanguage: lang } : {});
  let state: AgentState = startConversation(ctx).state;
  const replies: string[][] = [];
  const decisions: string[][] = [];
  for (const t of turns) {
    const r = await handleCustomerMessage(ctx, state, t, ports);
    state = r.state;
    replies.push(r.replies);
    decisions.push(r.decisions.map((d) => d.type));
  }
  return { state, replies, decisions, ports };
}

describe("hedge detection", () => {
  it.each(HEDGES)("'%s' is a hedge, never a yes and never a no", (text) => {
    expect(isHedge(text)).toBe(true);
    expect(yesNo(text)).toEqual({ yes: false, no: false });
  });
  it.each(["haan", "yes", "ok", "👍", "theek hai", "seri", "aama", "sahi hai", "हाँ"])("'%s' is still a yes and not a hedge", (text) => {
    expect(isHedge(text)).toBe(false);
    expect(yesNo(text).yes).toBe(true);
  });
  it("a bare 'hmm' is not a yes", () => {
    expect(yesNo("hmm").yes).toBe(false);
    expect(yesNo("hmmm").yes).toBe(false);
  });
});

describe("a hedge never writes", () => {
  const readBacks: [ReasonCode, string[]][] = [
    ["COD_NOT_READY", ["online pay karunga"]],
    ["COD_NOT_READY", ["kal shaam"]],
    ["CUSTOMER_NOT_REACHABLE", ["tomorrow evening"]],
    ["FUTURE_DELIVERY_REQUESTED", ["tomorrow morning"]],
    ["CUSTOMER_REFUSED", ["cancel it"]],
    ["ADDRESS_ISSUE", ["Flat 302, Sai Residency, MG Road, near SBI ATM, 400013"]],
  ];
  for (const [reason, setup] of readBacks) {
    it.each(HEDGES)(`${reason} read-back, then '%s': no write, still waiting for a yes (rules)`, async (h) => {
      const { state, ports, decisions } = await chat(reason, [...setup, h]);
      expect(ports.writes).toHaveLength(0);
      expect(state.phase).toBe("awaiting_confirmation");
      expect(state.pending).toBeTruthy();
      expect(decisions.at(-1)).toContain("hedge_wait");
    });
  }

  it("the reported chat: complaint, kal shaam, online pay karunga, hmm sochta hu: nothing written", async () => {
    const { ports, replies, state } = await chat(
      "COD_NOT_READY",
      ["ye kya baat hui mere pass to cash tha apke delivery vale ke phone hi nahi aya", "Kal shaam", "Online pay karunga", "hmm sochta hu"],
      makePorts({ nluMode: "rules" }),
      "hinglish",
    );
    expect(ports.writes).toHaveLength(0);
    expect(state.pending?.type).toBe("prepaid");
    // The first reply apologises and never says "pay cash on delivery".
    expect(replies[0].join(" ")).toMatch(/maafi/i);
    expect(replies[0].join(" ")).not.toMatch(/delivery par cash de sakte/i);
    // Hinglish throughout.
    expect(replies[2].join(" ")).toMatch(/Confirm kar lein/);
  });

  it("then 'haan' gets the read-back again (the last message wasn't the read-back), and the next 'haan' writes once", async () => {
    const { ports, decisions } = await chat("COD_NOT_READY", ["Online pay karunga", "hmm sochta hu", "haan"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(ports.writes).toHaveLength(0);
    expect(decisions.at(-1)).toContain("write_blocked_needs_readback");
    const again = await chat("COD_NOT_READY", ["Online pay karunga", "hmm sochta hu", "haan", "haan"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(again.ports.writes).toHaveLength(1);
  });

  it("even when the model says yes, a hedge blocks the write (llm_first)", async () => {
    const ports = makePorts({
      nluMode: "llm_first",
      understand: (i) =>
        i.maskedText.includes("soch")
          ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.7 })
          : llmUnderstanding({ intents: ["want_prepaid"], wants_prepaid: true, confidence: 0.9 }),
    });
    const { ports: p } = await chat("COD_NOT_READY", ["online pay karunga", "hmm sochta hu"], ports, "hinglish");
    expect(p.writes).toHaveLength(0);
  });

  it("when only the model hears the hedge, there is still no write (llm_first)", async () => {
    const ports = makePorts({
      nluMode: "llm_first",
      understand: (i) =>
        i.maskedText.includes("wife")
          ? llmUnderstanding({ intents: ["hedge"], confirmation: "none", confidence: 0.8 })
          : llmUnderstanding({ intents: ["want_prepaid"], wants_prepaid: true, confidence: 0.9 }),
    });
    const { ports: p } = await chat("COD_NOT_READY", ["online pay karunga", "ok, wife se baat karni hai"], ports, "hinglish");
    expect(p.writes).toHaveLength(0);
  });

  it("a hedge while collecting keeps the question open and is not counted as unclear", async () => {
    const { state, decisions, ports } = await chat("CUSTOMER_NOT_REACHABLE", ["hmm sochta hu", "hmm sochta hu", "hmm sochta hu"]);
    expect(state.phase).not.toBe("handed_off");
    expect(decisions.flat()).not.toContain("unclear");
    expect(ports.writes).toHaveLength(0);
  });

  it("a hedge with a real choice in it still moves forward to a read-back, never a write", async () => {
    const { state, ports } = await chat("COD_NOT_READY", ["hmm sochta hu online kar du"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(ports.writes).toHaveLength(0);
    expect(state.phase).toBe("awaiting_confirmation");
  });
});

describe("complaints", () => {
  it.each([
    "ye kya baat hui mere pass to cash tha apke delivery vale ke phone hi nahi aya",
    "यह क्या बात हुई? मेरे पास तो cash था. आपके delivery वाले का phone ही नहीं आया",
    "Your delivery guy never called me, I was home all day",
    "I had the cash ready and nobody came",
    "delivery boy bahut badtameez tha",
    "call pannala, veetla thaan irundhen",
  ])("'%s' is a complaint", (text) => {
    expect(isComplaint(text)).toBe(true);
  });
  it.each(["tomorrow evening", "haan", "online pay karunga", "no", "I have cash now, come tomorrow"])("'%s' is not a complaint", (text) => {
    expect(isComplaint(text)).toBe(false);
  });

  for (const reason of ["COD_NOT_READY", "CUSTOMER_NOT_REACHABLE", "FUTURE_DELIVERY_REQUESTED", "ADDRESS_ISSUE", "CUSTOMER_REFUSED"] as ReasonCode[]) {
    it(`${reason}: a complaint gets an apology first and the question again, with no write and no hand-off`, async () => {
      const { replies, state, ports, decisions } = await chat(reason, ["Your delivery guy never called me, I was home all day"]);
      expect(replies[0][0]).toMatch(/sorry/i);
      expect(state.phase).not.toBe("handed_off");
      expect(state.phase).not.toBe("closed");
      expect(ports.writes).toHaveLength(0);
      expect(decisions[0]).toContain("complaint_acknowledged");
      expect(decisions[0]).not.toContain("unclear");
    });
  }

  it("'you didn't even call me' is not an ask for a person", async () => {
    const { state } = await chat("CUSTOMER_NOT_REACHABLE", ["aapne call bhi nahi kiya, main ghar par hi tha"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(state.phase).not.toBe("handed_off");
  });

  it("a complaint plus a day: apology, then the read-back", async () => {
    const { replies, state } = await chat("CUSTOMER_NOT_REACHABLE", ["nobody called me! anyway come tomorrow evening"]);
    expect(replies[0][0]).toMatch(/sorry/i);
    expect(state.pending).toMatchObject({ type: "reattempt", slot: "evening" });
  });

  it("a complaint after the booking gets an apology, not a hand-off", async () => {
    const { state, replies } = await chat("CUSTOMER_NOT_REACHABLE", ["tomorrow evening", "yes", "last time your guy never called"]);
    expect(state.phase).toBe("done");
    expect(replies.at(-1)!.join(" ")).toMatch(/sorry/i);
  });
});

describe("questions about the order", () => {
  it.each(["kaunsa order tha?", "kitne ka hai?", "which product was it?", "how much do I have to pay", "कितने का है?", "evvalavu?"])(
    "'%s' is answered from the shipment, then the question again",
    async (text) => {
      const { replies, decisions, state, ports } = await chat("COD_NOT_READY", [text], makePorts({ nluMode: "rules" }), "hinglish");
      expect(decisions[0]).toContain("order_info_given");
      expect(decisions[0]).not.toContain("redirected");
      expect(replies[0].join(" ")).toMatch(/AWB/);
      expect(state.openQuestion).toBe("prepaid_or_slot");
      expect(ports.writes).toHaveLength(0);
    },
  );
});

describe("reply style", () => {
  it("a Guided brand never asks the model to reword", async () => {
    const ports = makePorts({ nluMode: "rules" });
    let called = 0;
    ports.compose = async () => {
      called++;
      return null;
    };
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    ctx.brandConfig = { ...ctx.brandConfig, replyStyle: "guided" };
    await handleCustomerMessage(ctx, startConversation(ctx).state, "tomorrow evening", ports);
    expect(called).toBe(0);
  });
});

describe("complaints in other states", () => {
  it("a complaint in the same message as the yes is still acknowledged before the confirmation", async () => {
    const { replies, ports } = await chat("COD_NOT_READY", ["can i pay thru gpay", "ya send it. and your delivery guy didn't even call me"]);
    expect(ports.writes).toHaveLength(1);
    expect(replies[1][0]).toMatch(/sorry/i);
  });
  it("a complaint with an ask for a person: apology, honest answer, then the hand-off", async () => {
    const { replies, state } = await chat("COD_NOT_READY", ["Is this a real person? I want to talk to someone, your courier was rude to me"]);
    expect(state.phase).toBe("handed_off");
    expect(replies[0][0]).toMatch(/sorry/i);
    expect(replies[0].join(" ")).toMatch(/automated/i);
  });
  it("the apology is not repeated word for word on a second complaint", async () => {
    const { replies } = await chat("COD_NOT_READY", ["your guy never called me", "and nobody came yesterday either, terrible"]);
    const apology = replies[0][0];
    expect(replies[1].join(" ")).not.toContain(apology);
  });
  it("'Address change karna hai' gets a lead-in before the request for the pieces", async () => {
    const { replies } = await chat("CUSTOMER_NOT_REACHABLE", ["Address change karna hai"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(replies[0][0]).toMatch(/^Zaroor/);
  });
});

describe("a day said with 'I'll tell you later'", () => {
  it.each(["Thursday shayad, baad mein bataunga", "maybe tomorrow, let me check and tell you", "गुरुवार शायद, बाद में बताऊँगा"])("'%s' waits, no read-back", async (text) => {
    const { state, decisions } = await chat("CUSTOMER_NOT_REACHABLE", [text]);
    expect(decisions[0]).toContain("hedge_wait");
    expect(state.pending).toBeUndefined();
  });
  it("'maybe tomorrow evening' is still a choice and gets a read-back", async () => {
    const { state } = await chat("CUSTOMER_NOT_REACHABLE", ["maybe tomorrow evening"]);
    expect(state.pending?.type).toBe("reattempt");
  });
});

describe("corrections are not hedges", () => {
  it("'nahi ruko, cash hi dunga, parso shaam aa jao' at a prepaid read-back switches to a re-attempt read-back", async () => {
    const { state, ports } = await chat("COD_NOT_READY", ["online pay karunga", "nahi ruko, cash hi dunga, parso shaam aa jao", "haan"], makePorts({ nluMode: "rules" }), "hinglish");
    expect(ports.writes).toHaveLength(1);
    expect(ports.writes[0]).toMatchObject({ type: "reattempt", slot: "evening" });
    expect(state.phase).toBe("done");
  });
  it("Roman Tamil 'konjam wait pannunga, veetla kettu solren' waits with no write", async () => {
    const { ports } = await chat("CUSTOMER_NOT_REACHABLE", ["naalaiku saayangalam", "konjam wait pannunga, veetla kettu solren"]);
    expect(ports.writes).toHaveLength(0);
  });
});

describe("a bare 'hmm' in any script", () => {
  it.each(["hmm", "hmmm", "ம்ம்", "हम्म"])("'%s' after a read-back writes nothing, even when the model says yes", async (h) => {
    const ports = makePorts({
      nluMode: "llm_first",
      understand: (i) =>
        i.maskedText === h ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.8 }) : llmUnderstanding({ intents: ["provide_slot"], day: { offset: 1, weekday: null, next_week: false, date_day: null, date_month: null }, slot: "morning", confidence: 0.9 }),
    });
    const { ports: p } = await chat("FUTURE_DELIVERY_REQUESTED", ["tomorrow morning", h], ports);
    expect(p.writes).toHaveLength(0);
  });
  it("a short reply the model reads as yes but the rules don't know is not enough to write", async () => {
    const ports = makePorts({
      nluMode: "llm_first",
      understand: (i) => (i.maskedText === "acha?" ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.7 }) : llmUnderstanding({ intents: ["want_prepaid"], wants_prepaid: true, confidence: 0.9 })),
    });
    const { ports: p } = await chat("COD_NOT_READY", ["online pay karunga", "acha?"], ports, "hinglish");
    expect(p.writes).toHaveLength(0);
  });
});

describe("address lead-ins and Roman Tamil landmarks", () => {
  it("drops 'en address:' and reads 'Pondy Bazaar pakkathula' as the landmark", async () => {
    const { parseAddress } = await import("@/lib/agent/nlu/address");
    const a = parseAddress("en address: No 8, Kamarajar Salai, T Nagar, Pondy Bazaar pakkathula, 600017");
    expect(a.line1).toBe("No 8, Kamarajar Salai, T Nagar");
    expect(a.landmark).toBe("Pondy Bazaar");
  });
  it.each(["my address is Flat 302, Sai Residency, MG Road", "mera address: Flat 302, Sai Residency, MG Road"])("'%s' keeps only the address", async (t) => {
    const { parseAddress } = await import("@/lib/agent/nlu/address");
    expect(parseAddress(t).line1).toBe("Flat 302, Sai Residency, MG Road");
  });
});
