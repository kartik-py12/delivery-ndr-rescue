// Live held-out CONV072 (25 Dec): a Hinglish close ended "...contact kar sakte hain: Dellivery
// support, right here in this chat." The platform's default desk contact is now said in the
// customer's language; a brand's own contact (a phone number, an email) stays as written.
import { describe, expect, it } from "vitest";
import { abuseClose, DEFAULT_OPS_CONTACT, opsContactFor } from "@/lib/agent/templates";
import { DEFAULT_BRAND_CONFIG } from "@/lib/brands/config";

describe("desk contact in the customer's language", () => {
  it("the default contact is the one in the brand config", () => {
    expect(DEFAULT_BRAND_CONFIG.opsContact).toBe(DEFAULT_OPS_CONTACT);
  });
  it("is translated for hinglish, hi and ta, and left in English for en", () => {
    expect(opsContactFor(DEFAULT_OPS_CONTACT, "en")).toBe(DEFAULT_OPS_CONTACT);
    for (const lang of ["hinglish", "hi", "ta"] as const) expect(opsContactFor(DEFAULT_OPS_CONTACT, lang)).not.toMatch(/right here in this chat/);
    expect(abuseClose("hinglish", opsContactFor(DEFAULT_OPS_CONTACT, "hinglish"))).toMatch(/isi chat mein/);
  });
  it("leaves a brand's own contact alone", () => {
    expect(opsContactFor("support@wakefit.co", "hi")).toBe("support@wakefit.co");
  });
});
