// Model-written replies: the template carries the facts, the model only rewords it, and code rejects
// any rewrite that changes a fact, promises something, drops the question or switches script.
import { describe, expect, it, vi } from "vitest";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { checkComposed, composeSystemPrompt, maskDraft, unmaskDraft, createSarvamComposer, VOICE_COMPOSE_TIMEOUT_MS, type ComposeInput } from "@/lib/agent/compose";
import type { AgentState } from "@/lib/agent/types";
import { makeCtx, makePorts } from "./agent.helpers";

const READBACK = "Confirm kar lein: delivery Saturday, 26 Dec (kal), shaam (4–8 baje) mein hogi. Book kar dein? Haan likhiye, ya bataiye kya badalna hai.";

describe("checkComposed", () => {
  it("accepts a natural rewrite that keeps every fact", () => {
    const out = "Theek hai! Toh delivery Saturday, 26 Dec (kal) shaam 4–8 baje ke beech kar dete hain. Book kar dein? Haan likh dijiye, ya bataiye kya badalna hai.";
    expect(checkComposed(READBACK, out, "hinglish")).toBeNull();
  });
  it.each([
    ["a changed date", "Delivery Saturday, 27 Dec shaam 4–8 baje. Book kar dein? Haan likhiye."],
    ["a changed weekday", "Delivery Friday, 26 Dec shaam 4–8 baje. Book kar dein? Haan likhiye."],
    ["a dropped time", "Delivery Saturday, 26 Dec ko. Book kar dein? Haan likhiye."],
    ["no question", "Delivery Saturday, 26 Dec, shaam 4–8 baje book kar di hai. Haan."],
    ["no yes word", "Delivery Saturday, 26 Dec, shaam 4–8 baje. Theek rahega?"],
    ["a promise", "Delivery Saturday, 26 Dec, shaam 4–8 baje, delivery wala pakka call karega. Book kar dein? Haan likhiye."],
    ["a discount", "Delivery Saturday, 26 Dec, shaam 4–8 baje, aapko discount milega. Book kar dein? Haan likhiye."],
    ["English for a Hinglish chat", "Delivery on Saturday, 26 Dec, evening 4–8 pm. Shall I book it? Reply Haan to confirm."],
    ["Devanagari for a Hinglish chat", "डिलीवरी Saturday, 26 Dec शाम 4–8 बजे। बुक कर दें? Haan लिखिए।"],
  ])("rejects %s", (_name, out) => {
    expect(checkComposed(READBACK, out, "hinglish")).not.toBeNull();
  });
  it("keeps links and placeholders exactly", () => {
    const draft = "Ho gaya! ✅ <NAME_1>, aapka order ab online payment par hai. Yahan pay karein: https://pay.example/AB12";
    expect(checkComposed(draft, "Ho gaya <NAME_1>! ✅ Ab aap online pay kar sakte hain: https://pay.example/AB12", "hinglish")).toBeNull();
    expect(checkComposed(draft, "Ho gaya <NAME_1>! ✅ Ab aap online pay kar sakte hain: https://pay.example/XX", "hinglish")).toBe("links");
    expect(checkComposed(draft, "Ho gaya! ✅ Ab aap online pay kar sakte hain: https://pay.example/AB12", "hinglish")).toBe("placeholders");
  });
  it("needs Devanagari for Hindi and Tamil script for Tamil", () => {
    const hi = "पुष्टि कर लें: डिलीवरी शनिवार, 26 दिसंबर को शाम (4–8 बजे) होगी। क्या बुक कर दें? \"हाँ\" लिखें।";
    expect(checkComposed(hi, "ठीक है, डिलीवरी शनिवार, 26 दिसंबर को शाम 4–8 बजे के बीच होगी। बुक कर दें? \"हाँ\" लिख दीजिए।", "hi")).toBeNull();
    expect(checkComposed(hi, "Theek hai, delivery shanivar 26 December shaam 4–8 baje. Book kar dein? हाँ likhiye.", "hi")).not.toBeNull();
  });
});

describe("maskDraft", () => {
  it("hides the name and the address from the model and puts them back", () => {
    const d = "Priya, confirm kar lein: Flat 302, Sai Residency, landmark SBI ATM, pincode 400013. Sahi hai? (Haan / Nahi)";
    const { masked, map } = maskDraft(d, { names: ["Priya"], address: ["Flat 302, Sai Residency", "SBI ATM", "400013"] });
    expect(masked).not.toMatch(/Priya|Sai Residency|400013/);
    expect(unmaskDraft(masked, map)).toBe(d);
  });
});

describe("composing in the engine", () => {
  async function turn(text: string, compose: (i: ComposeInput) => string | null, reason: Parameters<typeof makeCtx>[0] = "CUSTOMER_NOT_REACHABLE") {
    const inputs: ComposeInput[] = [];
    const ports = makePorts({ nluMode: "rules" });
    ports.compose = async (i) => {
      inputs.push(i);
      return compose(i);
    };
    const ctx = makeCtx(reason, { preferredLanguage: "en" });
    const s: AgentState = startConversation(ctx).state;
    const r = await handleCustomerMessage(ctx, s, text, ports);
    return { r, inputs, ports };
  }

  it("sends the model's rewrite when it keeps the facts", async () => {
    const { r } = await turn("nobody called me, come tomorrow evening", (i) => {
      const nums = i.draft.match(/\d+/g) ?? [];
      return `So sorry nobody called you, that's not okay. Shall we deliver on ${i.draft.match(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), \d+ \w+/)?.[0]} between ${nums.slice(-2).join("–")}? Reply Yes to confirm.`;
    });
    expect(r.decisions.map((d) => d.type)).toContain("reply_composed");
    expect(r.replies).toHaveLength(1);
    expect(r.replies[0]).toMatch(/^So sorry nobody called you/);
  });

  it("keeps the template when the rewrite changes the date", async () => {
    const { r } = await turn("tomorrow evening", () => "Shall we deliver on Friday, 1 Jan, 4–8 PM? Reply Yes.");
    expect(r.decisions.find((d) => d.type === "reply_template_kept")?.detail.reason).toBeTruthy();
    expect(r.replies.join(" ")).toMatch(/Just to confirm|confirm/i);
  });

  it("keeps the template when the model fails", async () => {
    const { r } = await turn("tomorrow evening", () => null);
    expect(r.decisions.map((d) => d.type)).toContain("reply_template_kept");
    expect(r.replies.length).toBeGreaterThan(0);
  });

  it("never asks the model to reword a STOP", async () => {
    const { inputs, r } = await turn("STOP", () => "bye");
    expect(inputs).toHaveLength(0);
    expect(r.replies.join(" ")).not.toBe("bye");
  });

  it("the model sees masked text only", async () => {
    const ctx = makeCtx("ADDRESS_ISSUE", { preferredLanguage: "en", customerFirstName: "Priya" });
    const ports = makePorts({ nluMode: "rules" });
    const inputs: ComposeInput[] = [];
    ports.compose = async (i) => {
      inputs.push(i);
      return null;
    };
    const s = startConversation(ctx).state;
    await handleCustomerMessage(ctx, s, "Flat 302, Sai Residency, MG Road, near SBI ATM, 400013, my number 9876543210", ports);
    const all = inputs.map((i) => i.draft + i.customerText).join(" ");
    expect(all).not.toMatch(/9876543210|Sai Residency|Priya/);
  });

  it("replyMode template turns it off", async () => {
    const ports = makePorts({ nluMode: "rules" });
    let called = 0;
    ports.compose = async () => {
      called++;
      return null;
    };
    ports.replyMode = "template";
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    await handleCustomerMessage(ctx, startConversation(ctx).state, "tomorrow evening", ports);
    expect(called).toBe(0);
  });
});

describe("createSarvamComposer", () => {
  it("sends strict JSON, no reasoning, and returns the reply", async () => {
    let body: Record<string, unknown> = {};
    const c = createSarvamComposer({
      apiKey: "k",
      fetchImpl: (async (_u: string, init: RequestInit) => {
        body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"Theek hai!"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const out = await c({ lang: "hinglish", reason: "COD_NOT_READY", tone: "friendly", customerText: "x", draft: "y", complaint: false, hedge: false });
    expect(out).toBe("Theek hai!");
    expect(body.reasoning_effort).toBe("none");
    expect((body.response_format as { type: string }).type).toBe("json_schema");
  });
  it("returns null on an HTTP error", async () => {
    const c = createSarvamComposer({ apiKey: "k", fetchImpl: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch });
    expect(await c({ lang: "en", reason: "x", tone: "friendly", customerText: "x", draft: "y", complaint: false, hedge: false })).toBeNull();
  });
  it("the prompt forbids promises and asks for an apology only on complaints", () => {
    const p = composeSystemPrompt("hinglish");
    expect(p).toMatch(/Never promise/);
    expect(p).toMatch(/No apology when they didn't complain/);
    expect(p).toMatch(/Never Devanagari/);
  });
});

// On a call the fixed templates carry the booking, and the model only joins in when the caller says
// something off-script (a complaint, a side question, an explanation, a hedge), with a spoken-style
// prompt and a short budget, so the call stays quick and still answers what they actually said.
describe("composing on a call", () => {
  async function voiceTurn(text: string, compose: (i: ComposeInput) => Promise<string | null> | string | null, lang: "en" | "hinglish" = "en") {
    const inputs: ComposeInput[] = [];
    const ports = makePorts({ nluMode: "rules" });
    ports.compose = async (i) => {
      inputs.push(i);
      return compose(i);
    };
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE", { channel: "voice", preferredLanguage: lang });
    const s: AgentState = startConversation(ctx).state;
    return { inputs, r: handleCustomerMessage(ctx, s, text, ports) };
  }

  it.each(["tomorrow", "evening", "tomorrow evening please"])("leaves an on-script answer (%s) to the template", async (text) => {
    const { inputs, r } = await voiceTurn(text, () => "should not be used?");
    await r;
    expect(inputs).toHaveLength(0);
  });

  it("rewords a complaint turn in spoken style, keeping the facts", async () => {
    const { inputs, r } = await voiceTurn("nobody called me, the courier never came", (i) => {
      expect(i.channel).toBe("voice");
      return "Oh, I'm so sorry nobody called you first. Which day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec.";
    });
    const res = await r;
    expect(inputs).toHaveLength(1);
    expect(res.replies).toEqual(["Oh, I'm so sorry nobody called you first. Which day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec."]);
    expect(res.decisions.map((d) => d.type)).toContain("reply_composed");
  });

  it("rewords side questions too: why are you calling, which order", async () => {
    for (const text of ["why are you calling me? what's the scene?", "which order is this?"]) {
      const { inputs, r } = await voiceTurn(text, () => null);
      await r;
      expect(inputs, text).toHaveLength(1);
    }
  });

  it("falls back to the template when the rewrite breaks a fact or reads like a chat", async () => {
    const { r } = await voiceTurn("nobody called me", () => "So sorry! 🙏 Which day should we come? Any day from Mon, 28 Dec to Fri, 1 Jan.");
    const res = await r;
    expect(res.decisions.find((d) => d.type === "reply_template_kept")).toBeTruthy();
    expect(res.replies.join(" ")).toMatch(/Mon, 28 Dec to Thu, 31 Dec/);
  });

  it("gives the model at most 2.5 s on a call, then speaks the template", async () => {
    vi.useFakeTimers();
    try {
      const { r } = await voiceTurn("nobody called me", () => new Promise((ok) => setTimeout(() => ok("too late?"), 4000)));
      await vi.advanceTimersByTimeAsync(VOICE_COMPOSE_TIMEOUT_MS + 10);
      const res = await r;
      expect(VOICE_COMPOSE_TIMEOUT_MS).toBeLessThanOrEqual(2500);
      expect(res.decisions.find((d) => d.type === "reply_template_kept")?.detail).toEqual({ reason: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("checkComposed on a call", () => {
  const draft = "I'm really sorry about this, it shouldn't have happened. I've noted what you told us.\n\nWhich day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec.";
  it("accepts a short spoken rewrite", () => {
    expect(checkComposed(draft, "I'm so sorry about that, I've noted it. Which day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec.", "en", { voice: true })).toBeNull();
  });
  it.each([
    ["an emoji", "So sorry 🙏 Which day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec.", "emoji"],
    ["a list", "So sorry.\n- Which day should we come?\n- Any day from Mon, 28 Dec to Thu, 31 Dec.", "format"],
    [
      "a long speech",
      "I am truly, deeply sorry that this happened to you, and I completely understand how frustrating it must be to wait at home for a parcel that never arrived and to get no call at all from anybody on our side, which is not the experience we want for you. Which day should we come? Any day from Mon, 28 Dec to Thu, 31 Dec.",
      "too_long",
    ],
  ])("rejects %s", (_n, out, why) => {
    expect(checkComposed(draft, out, "en", { voice: true })).toBe(why);
  });
});

describe("the spoken compose prompt", () => {
  it("asks for speech, not a chat message", () => {
    const p = composeSystemPrompt("en", "voice");
    expect(p).toMatch(/phone call|spoken/i);
    expect(p).toMatch(/no emoji/i);
    expect(p).toMatch(/bracket/i);
    expect(p).toMatch(/1.3 short sentences/i);
    expect(p).toMatch(/end with the draft's question/i);
    expect(p).not.toMatch(/WhatsApp/);
    expect(composeSystemPrompt("en")).toMatch(/WhatsApp/);
  });
});
