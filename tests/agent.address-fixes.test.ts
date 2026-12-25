// Address follow-ups from the messy eval set, tested in different wording: a hub-pickup question
// before the address, a correction to one piece of an address already given, the house word the
// model drops ("Ghar no 22" read as "no 22"), and instructions after the pincode. No network.
import { describe, expect, it } from "vitest";
import { applyCorrection, parseAddress, parseCorrection } from "@/lib/agent/nlu";
import { llmUnderstanding } from "@/lib/agent/llm";
import { allText, makeCtx, makePorts, run } from "./agent.helpers";

const decisions = (r: Awaited<ReturnType<typeof run>>) => r.turns.flatMap((t) => t.decisions);

describe("a hub-pickup question is answered, not handed to the desk", () => {
  it("rules: the bot says pickup isn't offered, then reads back the address sent next", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Is there a depot where I could collect it myself?", "fine, deliver to: C-9, Green Park Enclave, near Metro gate 2, 110016", "yes"]);
    expect(allText(r)).toMatch(/can't set up a pickup from our hub/);
    expect(r.ports.writes).toEqual([expect.objectContaining({ type: "address_update", line1: "C-9, Green Park Enclave", landmark: "Metro gate 2", pincode: "110016" })]);
    expect(r.state.phase).not.toBe("handed_off");
  });

  it("llm_first: a model that reads the hub question as 'wants a person' does not hand off", async () => {
    const ports = makePorts({
      understand: (i) =>
        /godown/i.test(i.maskedText)
          ? llmUnderstanding({ intents: ["ask_human"], asks_human: true, confidence: 0.9 })
          : /haan/i.test(i.maskedText)
            ? llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 })
            : null,
    });
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["main khud aake le lunga godown se, ho sakta hai?"], ports);
    expect(r.state.phase).not.toBe("handed_off");
    expect(allText(r)).toMatch(/hub se pickup hum is chat mein arrange nahi kar sakte/);
    expect(JSON.stringify(decisions(r))).toContain("hub_pickup_not_offered");
  });

  it("a real ask for a person next to it still reaches the desk", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["can I collect it from your warehouse? otherwise connect me to a human agent"]);
    expect(r.state.phase).toBe("handed_off");
  });
});

describe("a correction to one piece of the address", () => {
  it("'sorry, House 19 not 9' fixes the house number in the read-back and the write", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["House 9, Lake View Road, Koramangala, 560034", "near Forum mall", "sorry, House 19 not 9", "yes"]);
    expect(r.ports.writes).toEqual([expect.objectContaining({ line1: "House 19, Lake View Road, Koramangala", landmark: "Forum mall", pincode: "560034" })]);
    expect(r.turns[2].replies.join("\n")).toContain("House 19, Lake View Road");
  });

  it("Hinglish '41 hai, 14 nahi' while the read-back waits", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Plot 14, Indira Colony, Ram mandir ke paas, 302012", "41 hai, 14 nahi", "haan"]);
    expect(r.ports.writes).toEqual([expect.objectContaining({ line1: "Plot 41, Indira Colony", pincode: "302012" })]);
  });

  it("a street-name correction: 'Sector 21, not Sector 12'", () => {
    const c = parseCorrection("Sector 21, not Sector 12");
    expect(c).toEqual({ to: "Sector 21", from: "Sector 12" });
    expect(applyCorrection("B-3, Sector 12, Noida", c!)).toBe("B-3, Sector 21, Noida");
  });

  it("does not touch a word inside another token, and ignores ordinary sentences", () => {
    expect(applyCorrection("Flat 17, Sunrise", { to: "Flat 18", from: "7" })).toBeNull();
    expect(parseCorrection("I am not at home today")).not.toBeNull(); // parses, but...
    expect(applyCorrection("Flat 7, Sunrise", parseCorrection("I am not at home today")!)).toBeNull(); // ...fits no address
    expect(parseCorrection("Flat 3, Rose Villa, MG Road, near bus stand, not sure of pincode")).toBeNull();
  });
});

describe("address line exactness", () => {
  it("keeps the house word the model drops ('Ghar no 31' read as 'no 31')", async () => {
    const ports = makePorts({
      understand: (i) =>
        /<ADDR_/.test(i.maskedText)
          ? // The masker hides "no 31" but not "Ghar", so the model's span starts at the placeholder.
            llmUnderstanding({ intents: ["provide_address"], address: { line1: "<ADDR_1>, <ADDR_2>, <ADDR_3>", landmark: "Gurudwara", city: null, pincode: "<PIN_1>" }, confidence: 0.9 })
          : llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 }),
    });
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Ghar no 31, Gali 8, Krishna Nagar, Gurudwara ke paas, 110051", "haan ji"], ports);
    expect(r.ports.writes).toEqual([expect.objectContaining({ line1: "Ghar no 31, Gali 8, Krishna Nagar" })]);
  });

  it("keeps the area the model moved into the city field ('Powai' dropped from line1)", async () => {
    const ports = makePorts({
      understand: (i) =>
        /<ADDR_/.test(i.maskedText)
          ? llmUnderstanding({ intents: ["provide_address"], address: { line1: "Flat 3, Lake Homes", landmark: null, city: "Powai", pincode: "<PIN_1>" }, confidence: 0.9 })
          : llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 }),
    });
    const r = await run(makeCtx("ADDRESS_ISSUE"), ["Flat 3, Lake Homes, Powai, 400076", "no landmark", "yes"], ports);
    expect(r.ports.writes).toEqual([expect.objectContaining({ line1: "Flat 3, Lake Homes, Powai", pincode: "400076" })]);
  });

  it("drops an instruction joined after the pincode", () => {
    expect(parseAddress("address hai: D-7, Lajpat Nagar 2, central market ke paas, 110024 and please come in the evening")).toMatchObject({ line1: "D-7, Lajpat Nagar 2", landmark: "central market", pincode: "110024" });
    expect(parseAddress("C-44, Anna Nagar West, near Tower park, 600040 aur subah mat aana")).toMatchObject({ line1: "C-44, Anna Nagar West", pincode: "600040" });
  });

  it("keeps a real address part after the pincode", () => {
    expect(parseAddress("Flat 2, Palm Court, 400050, near Bandstand").landmark).toBe("Bandstand");
  });

  it("drops a lead-in that ends with a colon or dash", () => {
    expect(parseAddress("alright then deliver over here - H-45, MG Road, near Trinity metro, 560001")).toMatchObject({ line1: "H-45, MG Road", landmark: "Trinity metro" });
    expect(parseAddress("theek hai yahan bhej do: Flat 6B, Sai Residency, Baner, 411045").line1).toBe("Flat 6B, Sai Residency, Baner");
  });
});
