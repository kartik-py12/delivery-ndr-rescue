// The address flow suggests pincodes for a named place, but never adopts one without the customer.
import { describe, expect, it } from "vitest";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import { suggestPincodes } from "@/lib/geo";
import { makeCtx, makePorts } from "./agent.helpers";

describe("address flow with the pincode directory", () => {
  const ctx = makeCtx("ADDRESS_ISSUE", { currentAddress: { line1: "12, Mall Road", city: "Kapurthala", pincode: "144601" } });
  const ports = {
    ...makePorts(),
    suggestPincodes: (text: string, c: { city?: string }) => {
      const s = suggestPincodes(text, { city: c.city });
      return s ? { place: s.place, candidates: s.candidates } : null;
    },
  };

  it("suggests pincodes for a misspelt city and writes nothing until the customer sends one", async () => {
    let state = startConversation(ctx).state;
    const r = await handleCustomerMessage(ctx, state, "House 14, Gurudwara Road, Kapoorthula, near the bus stand", ports);
    state = r.state;
    expect(r.replies.join(" ")).toMatch(/1446\d\d/);
    expect(r.decisions.some((d) => d.type === "pincode_suggested")).toBe(true);
    expect(ports.writes).toHaveLength(0);
    const r2 = await handleCustomerMessage(ctx, state, "144601", ports);
    expect(r2.state.pending).toMatchObject({ type: "address_update", pincode: "144601" });
    expect(ports.writes).toHaveLength(0); // still waiting for the yes
  });

  it("adds no hint when the message names no place", async () => {
    const state = startConversation(ctx).state;
    const r = await handleCustomerMessage(ctx, state, "House 14, 2nd floor", ports);
    expect(r.decisions.some((d) => d.type === "pincode_suggested")).toBe(false);
  });
});
