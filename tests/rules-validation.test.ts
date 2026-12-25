import { describe, expect, it } from "vitest";
import { DEFAULT_BRAND_CONFIG, resolveBrandConfig } from "@/lib/brands/config";
import { changeLabel, diffConfigs, fieldErrors, makeBrandRulesSchema, overrideIssues, placeholdersIn, renderTemplate } from "@/lib/ops/rules";
import { requiredPlaceholders, templateCatalog } from "@/lib/ops/templates-catalog";

const schema = makeBrandRulesSchema(requiredPlaceholders());
const base = () => resolveBrandConfig("boAt");
const errorsOf = (cfg: unknown) => {
  const r = schema.safeParse(cfg);
  return r.success ? {} : fieldErrors(r.error.issues);
};

describe("brand rules schema: a brand can only tighten", () => {
  it("accepts the platform defaults", () => {
    expect(schema.safeParse(base()).success).toBe(true);
  });

  it("rejects a re-attempt window beyond the TMS limit", () => {
    expect(errorsOf({ ...base(), reattemptWindowDays: 4 })).toHaveProperty("reattemptWindowDays");
  });

  it("needs at least one slot, one language and one allowed fix", () => {
    const e = errorsOf({ ...base(), allowedSlots: [], languages: [], allowedActions: { reattempt: false, address_update: false, prepaid: false, rto: false } });
    expect(Object.keys(e)).toEqual(expect.arrayContaining(["allowedSlots", "languages", "allowedActions"]));
  });

  it("caps off-topic and unclear turns at the platform maximum", () => {
    const e = errorsOf({ ...base(), maxOffTopicTurns: 5, maxUnclearTurns: 0 });
    expect(e).toHaveProperty("maxOffTopicTurns");
    expect(e).toHaveProperty("maxUnclearTurns");
  });

  it("flags duplicate blocked phrases by position", () => {
    expect(errorsOf({ ...base(), blockedPhrases: ["legal notice", "Legal Notice"] })).toHaveProperty("blockedPhrases.1");
  });

  it("rejects a template override that promises a discount, in any language", () => {
    const e = errorsOf({ ...base(), templateOverrides: { done_reattempt: { en: "Booked for {day}, {slot}. You'll get a 10% discount for the trouble!", hi: "{day}, {slot} बुक हो गया। आपको डिस्काउंट मिलेगा।" } } });
    expect(e["templateOverrides.done_reattempt.en"]).toMatch(/promise/);
    expect(e["templateOverrides.done_reattempt.hi"]).toMatch(/promise/);
  });

  it("rejects an override that drops a required placeholder or invents one", () => {
    const e = errorsOf({ ...base(), templateOverrides: { confirm_reattempt: { en: "Shall we come {when}?" } } });
    expect(e["templateOverrides.confirm_reattempt.en"]).toMatch(/Unknown placeholder|Keep \{day\}/);
    expect(overrideIssues("Shall we come {when}?", ["day", "slot"])).toHaveLength(2);
  });

  it("rejects unknown template keys and languages", () => {
    const e = errorsOf({ ...base(), templateOverrides: { madeUp: { en: "hi" }, done_address: { fr: "Bonjour" } } });
    expect(e).toHaveProperty("templateOverrides.madeUp");
    expect(e).toHaveProperty("templateOverrides.done_address.fr");
  });

  it("normalises order and trims overrides so versions diff cleanly", () => {
    const r = schema.parse({ ...base(), allowedSlots: ["evening", "morning"], languages: ["ta", "en"], templateOverrides: { done_address: { en: "  Thanks, your address is updated.  " } } });
    expect(r.allowedSlots).toEqual(["morning", "evening"]);
    expect(r.languages).toEqual(["en", "ta"]);
    expect(r.templateOverrides).toEqual({ done_address: { en: "Thanks, your address is updated." } });
  });

  it("asks for text when an override is cleared instead of saving a blank message", () => {
    expect(errorsOf({ ...base(), templateOverrides: { done_address: { en: "  " } } })["templateOverrides.done_address.en"]).toMatch(/Write a message/);
  });
});

describe("template catalog", () => {
  it("renders every default with placeholders in all four languages and both tones", () => {
    for (const t of templateCatalog()) {
      for (const tone of ["friendly", "formal"] as const) {
        for (const lang of ["en", "hinglish", "hi", "ta"] as const) {
          const text = t.defaults[tone][lang];
          expect(text.length, `${t.key}/${tone}/${lang}`).toBeGreaterThan(10);
          expect(placeholdersIn(text).every((p) => ["name", "brand", "item", "day", "slot", "amount", "ops", "link"].includes(p)), `${t.key}/${lang}`).toBe(true);
        }
      }
    }
  });

  it("requires read-back details to stay in read-back overrides", () => {
    const req = requiredPlaceholders();
    expect(req.confirm_reattempt).toEqual(expect.arrayContaining(["day", "slot"]));
    expect(req.confirm_prepaid).toContain("amount");
    expect(req.abuse_close).toContain("ops");
  });

  it("covers exactly the templates the engine lets brands override", async () => {
    const { TEMPLATE_KEYS } = await import("@/lib/agent/overrides");
    expect(templateCatalog().map((t) => t.key).sort()).toEqual(Object.keys(TEMPLATE_KEYS).sort());
  });

  it("drops the AWB from defaults, since overrides can't name it", () => {
    for (const t of templateCatalog()) for (const l of ["en", "hinglish", "hi", "ta"] as const) expect(t.defaults.friendly[l], `${t.key}/${l}`).not.toMatch(/AWB|\u0000/);
  });

  it("every default passes its own validation, so 'reset to default' is always valid", () => {
    for (const t of templateCatalog()) expect(overrideIssues(t.defaults.friendly.en, t.required), t.key).toEqual([]);
  });

  it("renders a preview with sample values and leaves unknown tokens visible", () => {
    expect(renderTemplate("Hi {name}, {day} {slot} {oops}", { name: "Priya", day: "Fri", slot: "evening" })).toBe("Hi Priya, Fri evening {oops}");
  });
});

describe("diffConfigs", () => {
  it("lists changed leaves, arrays as a whole and templates per language", () => {
    const a = { ...DEFAULT_BRAND_CONFIG, templateOverrides: {} };
    const b = { ...a, tone: "formal", allowedSlots: ["evening"], allowedActions: { ...a.allowedActions, rto: false }, templateOverrides: { done_address: { ta: "நன்றி" } } };
    const changes = diffConfigs(a, b);
    expect(changes.map((c) => c.path)).toEqual(["allowedActions.rto", "allowedSlots", "templateOverrides.done_address.ta", "tone"]);
    expect(changes.find((c) => c.path === "allowedSlots")).toMatchObject({ before: "morning, afternoon, evening", after: "evening" });
    expect(changeLabel("templateOverrides.done_address.ta")).toBe("Template done_address (ta)");
  });
  it("is empty for identical configs", () => {
    expect(diffConfigs(base(), base())).toEqual([]);
  });
});

describe("template preview sample day", () => {
  it("is the real next delivery day, never a fixed date that reads as wrong on the day itself", async () => {
    const { previewSamples } = await import("@/lib/ops/templates-catalog");
    const brand = { displayName: "B", opsContact: "o" };
    // Fri 25 Dec 2026, 14:00 IST: tomorrow is Saturday 26 Dec.
    expect(previewSamples("en", brand, new Date("2026-12-25T08:30:00Z")).day).toBe("Saturday, 26 Dec (tomorrow)");
    // Sat 26 Dec: tomorrow is Sunday (no deliveries), so the sample is Monday 28 Dec.
    expect(previewSamples("hinglish", brand, new Date("2026-12-26T08:30:00Z")).day).toBe("Monday, 28 Dec (parso)");
  });
});
