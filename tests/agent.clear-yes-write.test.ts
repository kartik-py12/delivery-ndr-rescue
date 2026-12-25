// The rules engine is the conductor's fallback when the model is down or slow. On a live replay it
// booked Saturday evening on "Ja, alles gut" (speech-to-text noise) because the model reading said
// "yes". The write now also needs the conductor guard's clear yes, whatever the reading says.
import { describe, expect, it } from "vitest";
import { makeCtx, makePorts, run } from "./agent.helpers";
import { llmUnderstanding } from "@/lib/agent/llm";

const yesReading = () => llmUnderstanding({ intents: ["confirm_yes"], confirmation: "yes", confidence: 0.9 });

describe("rules engine: a write needs a clear yes", () => {
  it("'Ja, alles gut' read as yes by the model never writes; a real yes then does", async () => {
    const ports = makePorts({ understand: (i) => (i.maskedText.startsWith("Ja") ? yesReading() : null) });
    const r = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "Ja, alles gut. Ja, alles gut."], ports);
    expect(ports.writes).toHaveLength(0);
    expect(r.state.pending).toMatchObject({ dayOffset: 1, slot: "evening" });
    const r2 = await run(makeCtx("CUSTOMER_NOT_REACHABLE"), ["tomorrow evening", "Ja, alles gut.", "yes please"], makePorts());
    expect(r2.state.phase).toBe("done");
  });
});
