// Held-out CONV161 (live, 25 Dec): the model reads an address back with placeholders ("<ADDR_1>,
// near SBI ATM, Mumbai <PIN_1>"). The guard checked that masked text for the pincode, didn't find
// "400021", and stuck its own read-back under the model's: the customer saw the address twice.
// And "Great, updating it now." was said after "Done!" when the customer had asked nothing.
import { describe, expect, it } from "vitest";
import { conductorTurn } from "@/lib/agent/conductor/conductor";
import { startConversation } from "@/lib/agent/engine";
import { makeCtx, makePorts } from "./agent.helpers";
import { say, scripted } from "./conductor.helpers";

describe("conductor: address read-back written with placeholders", () => {
  it("says the address once, writes it on 'Yes, correct', and adds no filler after Done", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Mumbai", pincode: "400001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    ports.converse = scripted([
      say("Got it: <ADDR_1>, <ADDR_2>, near SBI ATM, Mumbai <PIN_1>. Shall I update your address to this?", {
        kind: "propose_address",
        line1: "<ADDR_1>, <ADDR_2>",
        landmark: "SBI ATM",
        city: "Mumbai",
        pincode: "<PIN_1>",
      }),
      say("Great, updating it now.", { kind: "confirm" }),
    ]);
    const first = "The address is wrong. It is B-17, Green Park Extension, near SBI ATM, pincode 400021";
    const r1 = await conductorTurn({ ...ctx, history: [] }, st, first, ports);
    expect(r1.replies).toEqual(["Got it: B-17, Green Park Extension, near SBI ATM, Mumbai 400021. Shall I update your address to this?"]);
    expect(r1.state.pending).toMatchObject({ type: "address_update", line1: "B-17, Green Park Extension", landmark: "SBI ATM", pincode: "400021" });

    const history = [{ from: "customer" as const, text: first }, ...r1.replies.map((text) => ({ from: "agent" as const, text }))];
    const r2 = await conductorTurn({ ...ctx, history }, r1.state, "Yes, correct", ports);
    expect(ports.writes).toHaveLength(1);
    expect(r2.replies).toHaveLength(1);
    expect(r2.replies[0]).not.toMatch(/updating it now/);
  });

  it("refuses an address that still holds a placeholder after unmasking", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Mumbai", pincode: "400001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    ports.converse = scripted([
      say("Shall I update it?", { kind: "propose_address", line1: "Flat 4, MG Road", landmark: "<ADDR_7>", city: "Mumbai", pincode: "400021" }),
      say("Shall I update it?", { kind: "propose_address", line1: "Flat 4, MG Road", landmark: "<ADDR_7>", city: "Mumbai", pincode: "400021" }),
    ]);
    const r = await conductorTurn({ ...ctx, history: [] }, st, "Flat 4, MG Road, 400021", ports);
    expect(r.decisions.filter((d) => d.type === "conductor_turn").map((d) => d.detail.verdict)).toContain("reply_bad_placeholder");
    expect(r.state.pending).toBeUndefined();
    expect(r.replies.join(" ")).not.toMatch(/<[A-Z]+_\d+>/);
  });
});

describe("conductor: a wrong-length pincode", () => {
  it("is recorded as rejected when the model asks for it again (held-out CONV156)", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Mumbai", pincode: "400001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    ports.converse = scripted([say("Hmm, that pincode has only 5 digits. Could you send the 6-digit one?", { kind: "none" })]);
    const r = await conductorTurn({ ...ctx, history: [] }, st, "Flat 302, Shanti Apartments, Sector 21, landmark Reliance Fresh, 40002", ports);
    expect(r.decisions).toContainEqual(expect.objectContaining({ type: "pincode_rejected", detail: expect.objectContaining({ pincode: "40002" }) }));
    expect(ports.writes).toHaveLength(0);
  });

  it("is not recorded for a valid six-digit pincode", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Mumbai", pincode: "400001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    ports.converse = scripted([say("Which landmark is near you?", { kind: "none" })]);
    const r = await conductorTurn({ ...ctx, history: [] }, st, "Flat 302, Shanti Apartments, Sector 21, 400021", ports);
    expect(r.decisions.some((d) => d.type === "pincode_rejected")).toBe(false);
  });
});

describe("conductor: Hindi and Tamil address read-backs", () => {
  it("a Hindi read-back with the address in Latin letters passes, and a yes to the same change writes it (held-out CONV155)", async () => {
    const base = makeCtx("ADDRESS_ISSUE");
    const ctx = { ...base, currentAddress: { line1: "12 Old Road", city: "Patna", pincode: "800001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const, lang: "hi" as const };
    const ports = makePorts();
    const action = { kind: "propose_address" as const, line1: "<ADDR_1>, <ADDR_2>, <ADDR_3>", landmark: "Government school", city: "Patna", pincode: "800012" };
    ports.converse = scripted([
      say("पुष्टि कर लें: <ADDR_1>, <ADDR_2>, <ADDR_3>, Government school के पास, Patna 800012। क्या यह सही है?", action),
      // The model reads the same address back again instead of confirming, with nothing to say.
      () => say("", action),
    ]);
    const first = "पता गलत है। Plot 9, Lane 4, Shivaji Colony, Government school के पास, पिनकोड 800012";
    const r1 = await conductorTurn({ ...ctx, history: [] }, st, first, ports);
    expect(r1.decisions.filter((d) => d.type === "conductor_turn").map((d) => d.detail.verdict)).toEqual(["ok"]);
    expect(r1.replies[0]).toMatch(/Shivaji Colony/);
    const history = [{ from: "customer" as const, text: first }, ...r1.replies.map((text) => ({ from: "agent" as const, text }))];
    const r2 = await conductorTurn({ ...ctx, history }, r1.state, "हाँ, सही है", ports);
    expect(ports.writes).toHaveLength(1);
    expect(r2.decisions.map((d) => d.type)).toContain("same_change_taken_as_yes");
  });
});

describe("conductor: the same placeholders on every turn", () => {
  it("the model copying the first turn's address tags on the next turn still finds them (held-out CONV164)", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Pune", pincode: "411001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    const action = { kind: "propose_address" as const, line1: "<ADDR_1>, <ADDR_2>, <ADDR_3>", landmark: "SBI ATM", city: "Pune", pincode: "<PIN_1>" };
    const seen: string[] = [];
    ports.converse = scripted([
      (i) => {
        seen.push(i.messages.map((m) => m.content).join("\n"));
        return say("Got it: <ADDR_1>, <ADDR_2>, <ADDR_3>, near SBI ATM, Pune <PIN_1>. Shall I update your address to this?", action);
      },
      (i) => {
        seen.push(i.messages.map((m) => m.content).join("\n"));
        // On "Yes, correct" the model proposes the same address again with the tags it saw before.
        return say("Updating it now.", action);
      },
    ]);
    const first = "House no is missing. Full address: Flat 302, Shanti Apartments, Sector 21, landmark SBI ATM, 411021";
    const r1 = await conductorTurn({ ...ctx, history: [] }, st, first, ports);
    const history = [{ from: "customer" as const, text: first }, ...r1.replies.map((text) => ({ from: "agent" as const, text }))];
    const r2 = await conductorTurn({ ...ctx, history }, r1.state, "Yes, correct", ports);
    expect(seen[1]).toContain("<ADDR_1>, <ADDR_2>, <ADDR_3>, landmark SBI ATM, <PIN_1>");
    expect(r2.decisions.map((d) => d.detail.verdict)).not.toContain("reply_bad_placeholder");
    expect(ports.writes).toEqual([expect.objectContaining({ type: "address_update", line1: "Flat 302, Shanti Apartments, Sector 21", pincode: "411021" })]);
  });
});

describe("conductor: a refusal with no line of its own", () => {
  it("reads the open change back again instead of handing a 'yes, correct' to the desk", async () => {
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Pune", pincode: "411001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    const ok = { kind: "propose_address" as const, line1: "<ADDR_1>, <ADDR_2>, <ADDR_3>", landmark: "SBI ATM", city: "Pune", pincode: "<PIN_1>" };
    const bad = { ...ok, line1: "<ADDR_9>" };
    ports.converse = scripted([say("Got it: <ADDR_1>, <ADDR_2>, <ADDR_3>, near SBI ATM, Pune <PIN_1>. Shall I update it?", ok), say("Updating.", bad), say("Updating.", bad)]);
    const first = "Flat 302, Shanti Apartments, Sector 21, landmark SBI ATM, 411021";
    const r1 = await conductorTurn({ ...ctx, history: [] }, st, first, ports);
    const history = [{ from: "customer" as const, text: first }, ...r1.replies.map((text) => ({ from: "agent" as const, text }))];
    const r2 = await conductorTurn({ ...ctx, history }, r1.state, "Yes, correct", ports);
    expect(r2.handoff).toBeUndefined();
    expect(r2.state.readBackLive).toBe(true);
    expect(r2.replies.join(" ")).toMatch(/411021/);
    expect(ports.writes).toHaveLength(0);
  });
});

describe("conductor: STOP in Hinglish", () => {
  it("confirms the opt-out in Hinglish, with no model call (held-out CONV242)", async () => {
    const ctx = makeCtx("CUSTOMER_NOT_REACHABLE");
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    ports.converse = scripted([]);
    const r = await conductorTurn({ ...ctx, history: [] }, st, "stop bhejna band karo", ports);
    expect(r.outcome).toBe("opt_out");
    expect(r.state.lang).toBe("hinglish");
    expect(r.replies.join(" ")).not.toMatch(/unsubscribed/);
  });
});

describe("conductor: a bad pincode, then the model is down", () => {
  it("keeps the address given, so the rules engine completes it with the corrected pincode (held-out CONV183)", async () => {
    const { handleTurn } = await import("@/lib/agent/turn");
    const ctx = { ...makeCtx("ADDRESS_ISSUE"), currentAddress: { line1: "12 Old Road", city: "Mumbai", pincode: "400001" } };
    const st = { ...startConversation(ctx).state, engine: "conductor" as const };
    const ports = makePorts();
    const bad = { kind: "propose_address" as const, line1: "<ADDR_1>, <ADDR_2>, <ADDR_3>", landmark: "Hanuman temple", city: "Mumbai", pincode: "40002" };
    ports.converse = scripted([say("Updating.", bad), say("Updating.", bad), null]);
    const first = "Address galat hai. Flat 302, Shanti Apartments, Sector 21, Hanuman temple ke paas, pincode 40002";
    const r1 = await handleTurn({ ...ctx, history: [] }, st, first, ports);
    expect(r1.state.draft).toMatchObject({ line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "Hanuman temple" });
    const history = [{ from: "customer" as const, text: first }, ...r1.replies.map((text) => ({ from: "agent" as const, text }))];
    const r2 = await handleTurn({ ...ctx, history }, r1.state, "Sorry, 400021 hai", ports);
    expect(r2.state.pending).toMatchObject({ type: "address_update", line1: "Flat 302, Shanti Apartments, Sector 21", pincode: "400021" });
  });
});
