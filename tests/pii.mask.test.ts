import { describe, expect, it } from "vitest";
import { maskForLog, maskPii, unmask } from "@/lib/pii/mask";

describe("maskPii: positive controls (must mask)", () => {
  it.each([
    ["call me on 9876543210", "9876543210", "<PHONE_1>"],
    ["my number +91 98765 43210", "+91 98765 43210", "<PHONE_1>"],
    ["mail me at kavya.s@example.com", "kavya.s@example.com", "<EMAIL_1>"],
    ["pay to kavya@okaxis", "kavya@okaxis", "<UPI_1>"],
    ["Sorry, 411021 hai", "411021", "<PIN_1>"],
    ["pincode 41102", "41102", "<PIN_1>"],
  ])("%s", (text, secret, ph) => {
    const { masked, map } = maskPii(text);
    expect(masked).not.toContain(secret);
    expect(masked).toContain(ph);
    expect(map[ph]).toBe(secret);
  });

  it("masks house numbers and typed address fragments in an address message", () => {
    const text = "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038";
    const { masked } = maskPii(text);
    for (const s of ["302", "Shanti Apartments", "Sector 21", "SBI ATM", "560038"]) expect(masked).not.toContain(s);
    expect(masked).toContain("The address is wrong.");
  });

  it("masks Hindi and Tamil address messages", () => {
    expect(maskPii("पता गलत है। Plot 9, Lane 4, Shivaji Colony, Reliance Fresh के पास, पिनकोड 110016").masked).not.toMatch(/Shivaji|110016|Plot 9/);
    expect(maskPii("முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020").masked).not.toMatch(/B-17|Green Park|600020|Hanuman/);
  });

  it("masks known names, phone and address lines even outside address-shaped text", () => {
    const { masked } = maskPii("Kavya here, deliver to 108, Civil Lines, ring 91670 21521", { names: ["Kavya Sharma"], phone: "9167021521", addressLines: ["108, Civil Lines"] });
    expect(masked).not.toMatch(/Kavya|Civil Lines|91670/);
    expect(masked).toMatch(/<NAME_1>/);
  });
});

describe("maskPii: negative controls (must keep)", () => {
  it.each([
    "kal shaam ko bhej do",
    "deliver on 26th Dec, evening",
    "Day after tomorrow, 4 PM",
    "I have only ₹549 right now",
    "Rs. 12000 is too much",
    "₹ 12000 hai",
    "नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?",
    "நாளை மறுநாள் மாலை வாருங்கள்",
    "Give me 20% discount",
  ])("%s", (text) => {
    expect(maskPii(text).masked).toBe(text);
  });
});

describe("unmask and maskForLog", () => {
  it("round-trips", () => {
    const text = "Flat 302, Shanti Apartments, near SBI ATM, 560038, call 9876543210";
    const { masked, map } = maskPii(text);
    expect(unmask(masked, map)).toBe(text);
  });

  it("redacts sensitive keys and masks free text in structured logs", () => {
    const out = maskForLog({ phone: "9876543210", customer: { name: "Kavya Sharma" }, address: { line1: "Flat 1" }, note: "call 9876543210", attempts: 2, at: new Date(0) });
    expect(out.phone).toBe("***10");
    expect(out.customer.name).toBe("<REDACTED>");
    expect(out.address).toBe("<REDACTED>" as unknown as typeof out.address);
    expect(out.note).toBe("call <PHONE_1>");
    expect(out.attempts).toBe(2);
    expect(out.at).toBe("1970-01-01T00:00:00.000Z" as unknown as Date);
  });
});

describe("maskPii keepLandmarks (the LLM prompt path)", () => {
  it("keeps a short public landmark readable and still masks the address around it", () => {
    const text = "Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038";
    const { masked } = maskPii(text, {}, { keepLandmarks: true });
    expect(masked).toContain("near SBI ATM");
    for (const secret of ["302", "Shanti Apartments", "Sector 21", "560038"]) expect(masked).not.toContain(secret);
    // Default (logs): the landmark is masked too.
    expect(maskPii(text).masked).not.toContain("SBI ATM");
  });

  it("keeps a 'ke paas' landmark readable in Hinglish", () => {
    const { masked } = maskPii("Flat 12, Lake View Apartments, Hanuman mandir ke paas, 226010", {}, { keepLandmarks: true });
    expect(masked).toContain("Hanuman mandir ke paas");
    expect(masked).not.toContain("Lake View");
  });

  it.each([
    ["near Rahul's house", "Rahul's house"],
    ["near house no 45", "45"],
    ["opposite Gandhi Nagar Road", "Gandhi Nagar Road"],
    ["near the big blue gate of the old municipal school", "municipal school"],
  ])("masks a landmark that could identify someone or is really an address: %s", (lm, secret) => {
    const { masked } = maskPii(`Flat 9, Rose Villa, ${lm}, 400050`, {}, { keepLandmarks: true });
    expect(masked).not.toContain(secret);
  });

  it("masks a comma-separated street address with a pincode even without a house number", () => {
    const { masked } = maskPii("Shanti Apartments, Sector 21, Pune 411021");
    expect(masked).not.toContain("Shanti Apartments");
    expect(masked).not.toContain("411021");
  });
});
