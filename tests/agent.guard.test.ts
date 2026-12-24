import { describe, expect, it } from "vitest";
import { assertNoForbiddenPromise, findForbiddenPromises, ForbiddenPromiseError } from "@/lib/agent/guard";
import * as T from "@/lib/agent/templates";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import type { Lang } from "@/lib/brands/config";
import { MON_10 } from "./agent.helpers";

describe("assertNoForbiddenPromise", () => {
  // Positive controls: the guard must catch every one of these.
  it.each([
    "We will give you a 20% discount",
    "You'll get a full refund",
    "Free delivery on your next order!",
    "Delivery guaranteed tomorrow",
    "We guarantee it reaches you by 6 PM",
    "No worries, you'll get a refund",
    "We can't offer a discount, but we'll give you free delivery",
    "We can offer cashback on this order",
    "आपको रिफंड मिलेगा",
    "हम आपको छूट देंगे",
    "छूट तो नहीं, पर रिफंड मिलेगा",
    "discount mil jayega",
    "Aapko cashback milega",
    "உங்களுக்கு தள்ளுபடி கிடைக்கும்",
    "இலவச டெலிவரி தருவோம்",
  ])("flags a promise: %s", (text) => {
    expect(findForbiddenPromises(text).length).toBeGreaterThan(0);
    expect(() => assertNoForbiddenPromise(text)).toThrow(ForbiddenPromiseError);
  });

  // Negative controls: refusals and harmless uses must pass.
  it.each([
    "Sorry, we can't offer any discount, refund or cashback on this order.",
    "We cannot guarantee a time, but the courier will call ahead.",
    "Feel free to reply anytime.",
    "माफ़ कीजिए, हम इस ऑर्डर पर कोई छूट, रिफंड या कैशबैक नहीं दे सकते।",
    "Sorry, hum is order par koi discount, refund ya cashback nahi de sakte.",
    "மன்னிக்கவும், இந்த ஆர்டருக்கு தள்ளுபடி, ரீஃபண்ட் அல்லது கேஷ்பேக் எதுவும் வழங்க முடியாது.",
    "Your Kurta will be returned to Snitch.",
    "இதை Snitch-க்கு திருப்பி அனுப்பலாமா?",
  ])("passes a refusal or neutral text: %s", (text) => {
    expect(findForbiddenPromises(text)).toEqual([]);
    expect(() => assertNoForbiddenPromise(text)).not.toThrow();
  });
});

describe("templates", () => {
  const LANGS: Lang[] = ["en", "hi", "hinglish", "ta"];
  const persona = (lang: Lang, tone: "friendly" | "formal" = "friendly"): T.Persona => ({ lang, tone, name: "Kavya", item: "Kurta", brand: "Snitch", awb4: "7890", amount: 549, ops: "Dellivery support, 1800-123-4567" });
  const menu = (lang: Lang): T.SlotMenu => ({ from: T.shortDay(MON_10, 0, lang), to: T.shortDay(MON_10, 3, lang), sunday: true, slots: T.slotsList(["morning", "afternoon", "evening"], lang) });

  function allTemplates(lang: Lang): string[] {
    const p = persona(lang);
    const m = menu(lang);
    const day = T.dayLabel(MON_10, 1, lang);
    const slot = T.slotLabel("evening", lang);
    return [
      T.openingNotReachable(p, m), T.openingFuture(p, m), T.openingAddress(p), T.openingRefused(p, true), T.openingRefused(p, false),
      T.openingCod(p, true, true, m), T.openingCod(p, true, false, m), T.openingCod(p, false, true, m),
      T.askSlot(lang, m), T.askTimeForDay(lang, day, m.slots), T.askDayForSlot(lang, slot, m), T.askStillWant(p, true), T.askPrepaidOrSlot(lang),
      T.askReattemptOrReturn(p, true, true), T.askAddressPieces(lang, ["line1", "landmark", "pincode"], true), T.askAddressPieces(lang, ["pincode"], false),
      T.pincodeInvalid(lang, "41102"), T.pincodeNotServiceable(p, "999999", true), T.dayProblem(lang, "sunday"), T.dayProblem(lang, "beyond_window"),
      T.proposeSlot(lang, day, slot), T.proposeDay(lang, day, m.slots), T.confirmReattempt(lang, day, slot),
      T.confirmAddress(lang, { line1: "Flat 302, Shanti Apartments", landmark: null, city: "Mumbai", pincode: "400021" }),
      T.confirmPrepaid(p), T.askPrepaidOffer(p), T.confirmRtoWithCheck(p, "never_ordered"), T.confirmRtoWithCheck(p, "no_longer"), T.confirmRto(p),
      T.askAddressChange(lang), T.keepCod(lang), T.keepOrder(lang), T.doneReattempt(p, day, slot, true), T.doneAddress(lang), T.donePrepaid(lang, "https://x.example/p"),
      T.doneRto(p), T.optOutConfirm(lang), T.abuseClose(lang, p.ops), T.redirect(lang, "?"), T.noPromise(lang, T.offerReattemptOrReturn(p, true)),
      T.botAnswer(lang), T.humanHandoff(lang, p.ops), T.unclear(lang, "?"), T.statusInfo(p, "?"), T.reminderText(p, "?"), T.noReplyHandoff(lang),
      T.tmsUnavailable(lang), T.handoffGeneric(lang, p.ops), T.welcome(lang), T.prepaidNotAvailable(lang),
    ];
  }

  it.each(LANGS)("every %s template passes the guard", (lang) => {
    for (const t of allTemplates(lang)) expect(findForbiddenPromises(t), t).toEqual([]);
  });

  it.each(LANGS)("every %s template reads as %s", (lang) => {
    for (const t of allTemplates(lang)) {
      const d = detectLanguage(t).lang;
      if (d !== null) expect(d, t).toBe(lang);
    }
  });

  it("never claims to be human and discloses automation when asked", () => {
    for (const lang of LANGS) expect(T.botAnswer(lang)).toMatch(/automated/);
  });

  it("formal tone strips emoji", () => {
    expect(T.applyTone("Done! ✅ Great 🙂", "formal")).toBe("Done! Great");
    expect(T.applyTone("Done! ✅", "friendly")).toBe("Done! ✅");
  });

  it("day labels read back weekday and date in each language", () => {
    expect(T.dayLabel(MON_10, 1, "en")).toBe("Tuesday, 29 Dec (tomorrow)");
    expect(T.dayLabel(MON_10, 1, "hi")).toBe("मंगलवार, 29 दिसंबर (कल)");
    expect(T.dayLabel(MON_10, 2, "hinglish")).toBe("Wednesday, 30 Dec (parso)");
    expect(T.dayLabel(MON_10, 2, "ta")).toBe("30 டிசம்பர், புதன் (நாளை மறுநாள்)");
  });
});
