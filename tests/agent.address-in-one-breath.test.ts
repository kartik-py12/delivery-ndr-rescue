// Addresses said the way people say them on a call (persona review, 25 Dec): a correction inside the
// address ("flat 4B, not 3B"), a delivery time in the same breath, a spoken landmark ("paas mein X
// hai", "பக்கத்துல X இருக்கு"). Each one used to be read back wrong, so the customer couldn't say yes.
import { describe, expect, it } from "vitest";
import { parseAddress } from "@/lib/agent/nlu";
import { makeCtx, MON_10, run } from "./agent.helpers";

describe("an address said in one breath with a correction, a time or a spoken landmark", () => {
  it("English: 'flat 4B, not 3B' keeps 4B only", () => {
    const a = parseAddress("It's flat 4B, not 3B. Sunrise Apartments, Linking Road, Bandra West, near HDFC Bank, pincode 400050. And come tomorrow evening if you can.");
    expect(a.line1).toBe("flat 4B, Sunrise Apartments, Linking Road, Bandra West");
    expect(a.landmark).toBe("HDFC Bank");
    expect(a.pincode).toBe("400050");
  });

  it("Hinglish: drops the time and the complaint, applies 'flat 4 hai 3 nahi', finds 'paas mein X hai'", () => {
    const a = parseAddress("Kal shaam ko aana, aur address galat likha hai, flat 4 hai 3 nahi. Shanti Niwas, MG Road, Sector 14, paas mein Apollo pharmacy hai, pincode 122001.");
    expect(a.line1).toBe("flat 4, Shanti Niwas, MG Road, Sector 14");
    expect(a.landmark).toBe("Apollo pharmacy");
    expect(a.pincode).toBe("122001");
  });

  it("Tamil: 'பக்கத்துல X இருக்கு' is the landmark", () => {
    const a = parseAddress("வீட்டு எண் 12, காந்தி தெரு, அண்ணா நகர். பக்கத்துல முருகன் கோவில் இருக்கு. பின்கோடு 600040.");
    expect(a.line1).toBe("வீட்டு எண் 12, காந்தி தெரு, அண்ணா நகர்");
    expect(a.landmark).toBe("முருகன் கோவில்");
    expect(a.pincode).toBe("600040");
  });

  it("keeps abbreviations with a full stop inside one part", () => {
    expect(parseAddress("Flat No. 12, Dr. Ambedkar Road, Dadar, pincode 400014").line1).toBe("Flat No. 12, Dr. Ambedkar Road, Dadar");
  });

  it("books the English one in one read-back and one write", async () => {
    const r = await run(makeCtx("ADDRESS_ISSUE", { now: MON_10 }), [
      "It's flat 4B, not 3B. Sunrise Apartments, Linking Road, Bandra West, near HDFC Bank, pincode 400050. And come tomorrow evening if you can.",
      "yes",
    ]);
    expect(r.ports.writes).toHaveLength(1);
    expect(r.ports.writes[0]).toMatchObject({ type: "address_update", line1: "flat 4B, Sunrise Apartments, Linking Road, Bandra West", landmark: "HDFC Bank", pincode: "400050" });
  });
});
