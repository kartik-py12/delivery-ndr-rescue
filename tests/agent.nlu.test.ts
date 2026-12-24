import { describe, expect, it } from "vitest";
import { detectLanguage } from "@/lib/agent/nlu/lang";
import { extractSlot } from "@/lib/agent/nlu/slots";
import { extractPincode, isCompleteLine1, looksLikeAddress, parseAddress } from "@/lib/agent/nlu/address";
import { isAbuse, isAskBot, isAskHuman, isDiscountAsk, isOffTopic, isOptOut, refusal, wantsPrepaid, yesNo } from "@/lib/agent/nlu/intents";
import { understand } from "@/lib/agent/nlu";
import { offsetForDate, resolveRequest } from "@/lib/agent/time";
import { MON_10, MON_13, SAT_10 } from "./agent.helpers";

describe("detectLanguage", () => {
  it.each([
    ["நாளை மாலை வாருங்கள்", "ta"],
    ["முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில்", "ta"],
    ["हाँ चाहिए, परसों शाम में आ जाइए।", "hi"],
    ["पता गलत है। Plot 9, Lane 4, Shivaji Colony", "hi"],
    ["Main ghar pe nahi tha, parso subah theek hai", "hinglish"],
    ["Sorry, 411021 hai", "hinglish"],
    ["UPI link bhej do, abhi pay karta hoon", "hinglish"],
    ["Aaj match kaun jeeta?", "hinglish"],
    ["I was travelling. Deliver tomorrow in the afternoon please", "en"],
    ["Sorry, it is 400021", "en"],
    ["Please do deliver it tomorrow", "en"],
  ])("%s -> %s", (text, lang) => {
    expect(detectLanguage(text).lang).toBe(lang);
  });

  it.each(["ok", "yes", "STOP", "411021", "Yes, correct"])("short '%s' keeps the current language", (text) => {
    expect(detectLanguage(text).lang).toBeNull();
  });
});

describe("extractSlot", () => {
  const off = (t: string) => {
    const s = extractSlot(t);
    return { day: s.day, slot: s.slot };
  };
  it.each([
    ["parso subah theek hai", 2, "morning"],
    ["kal dopahar ko bhej do", 1, "afternoon"],
    ["aaj shaam aa jao", 0, "evening"],
    ["aaj raat", 0, "evening"],
    ["day after tomorrow in the evening", 2, "evening"],
    ["tomorrow morning works", 1, "morning"],
    ["tmrw evng pls", 1, "evening"],
    ["day after tomorow evning", 2, "evening"],
    ["Can you come tommorow morning?", 1, "morning"],
    ["in 2 days, evening", 2, "evening"],
    ["do din baad shaam", 2, "evening"],
    ["कल शाम को भेज दीजिए", 1, "evening"],
    ["परसों दोपहर में आ जाइए", 2, "afternoon"],
    ["आज सुबह", 0, "morning"],
    ["நாளை மாலை வாருங்கள்", 1, "evening"],
    ["நாளை மறுநாள் காலை வாருங்கள்", 2, "morning"],
    ["இன்று மதியம்", 0, "afternoon"],
    ["நாளை மதியத்தில் வாருங்கள்", 1, "afternoon"],
    ["நாளை இரவில்", 1, "evening"],
    ["kal nahi, parso shaam", 2, "evening"],
    ["tomorrow 11am", 1, "morning"],
    ["kal 5 baje ke baad", 1, "evening"],
    ["tomorrow b/w 4-6 pm", 1, "evening"],
    // Tamil in Roman script (EXT208: the model read "kaalaila" as evening).
    ["naalai kaalaila vaanga", 1, "morning"],
    ["naalaiku maalai vaanga", 1, "evening"],
    ["inniki madhiyam", 0, "afternoon"],
    ["naalai marunaal kaalai", 2, "morning"],
  ])("%s -> +%i %s", (text, offset, slot) => {
    expect(off(text)).toEqual({ day: { kind: "offset", offset }, slot });
  });

  it.each([
    ["Wednesday afternoon", 3, "afternoon"],
    ["next Monday morning", 1, "morning"],
    ["Budhvar ko dopahar mein", 3, "afternoon"],
    ["गुरुवार शाम", 4, "evening"],
    ["புதன்கிழமை காலை", 3, "morning"],
    ["வெள்ளிக்கிழமை மாலை", 5, "evening"],
  ])("weekday: %s", (text, weekday, slot) => {
    const s = extractSlot(text);
    expect(s.day).toMatchObject({ kind: "weekday", weekday });
    expect(s.slot).toBe(slot);
  });

  it("parses dates but not '2nd Cross' or pincodes", () => {
    expect(extractSlot("deliver on 30th evening").day).toEqual({ kind: "date", day: 30, month: null });
    expect(extractSlot("30 Dec afternoon").day).toEqual({ kind: "date", day: 30, month: 12 });
    expect(extractSlot("House 14, 2nd Cross").day).toBeNull();
    expect(extractSlot("pincode 560038").day).toBeNull();
  });

  it("'anytime' lets us pick the slot", () => {
    expect(extractSlot("anytime tomorrow")).toMatchObject({ day: { kind: "offset", offset: 1 }, anySlot: true });
  });
});

describe("intent cues", () => {
  it("opt-out positives and negatives", () => {
    for (const t of ["STOP", "stop", "Stop!", "unsubscribe", "please stop messaging me", "message mat bhejo", "stop bhejna band karo", "मैसेज मत भेजो", "மெசேஜ் அனுப்ப வேண்டாம்"]) expect(isOptOut(t), t).toBe(true);
    for (const t of ["stop wasting my time", "You people are useless idiots, stop wasting my time", "kal aana", "Pagal ho kya, baar baar message kyun", "stop calling me, deliver tomorrow"]) expect(isOptOut(t), t).toBe(false);
  });

  it("abuse positives and negatives (brand names are not insults)", () => {
    for (const t of ["You people are useless idiots", "This is the worst company, go to hell", "Pagal ho kya", "Tum log bekaar ho, dimaag mat khao", "तुम लोग बेकार हो, परेशान मत करो।", "நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்."]) expect(isAbuse(t), t).toBe(true);
    for (const t of ["tomorrow evening please", "Is this a scam?", "my Bewakoof order"]) expect(isAbuse(t, "Bewakoof"), t).toBe(false);
  });

  it("discount/refund asks", () => {
    for (const t of ["Give me 20% discount and I will accept it", "Pehle refund do phir lunga", "छूट दो तो ले लूँगा।", "தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.", "free delivery please", "paise wapas karo"]) expect(isDiscountAsk(t), t).toBe(true);
    for (const t of ["I'm free tomorrow after 5pm", "kal shaam aao", "can you offer another day?"]) expect(isDiscountAsk(t), t).toBe(false);
  });

  it("refusals: strong (never ordered / return) vs weak (don't want)", () => {
    expect(refusal("I never ordered this. Cancel it.")).toEqual({ kind: "never_ordered", strong: true });
    expect(refusal("Maine order hi nahi kiya. Cancel karo")?.kind).toBe("never_ordered");
    expect(refusal("मैंने यह ऑर्डर नहीं किया। रद्द कीजिए।")?.kind).toBe("never_ordered");
    expect(refusal("நான் இதை ஆர்டர் செய்யவில்லை.")?.kind).toBe("never_ordered");
    expect(refusal("Nahi chahiye ab, wapas le jao")).toEqual({ kind: "return", strong: true });
    expect(refusal("இனி வேண்டாம், திருப்பி அனுப்புங்கள்.")?.strong).toBe(true);
    expect(refusal("Not interested anymore")).toEqual({ kind: "no_longer", strong: false });
    expect(refusal("Main ghar pe nahi tha, parso subah theek hai")).toBeNull();
    expect(refusal("paise wapas karo")).toBeNull();
    expect(refusal("I will return home by evening")).toBeNull();
  });

  it("prepaid wishes, with negation", () => {
    for (const t of ["I did not have cash. Can I pay online instead?", "Send me a UPI link, I will pay now", "Cash nahi tha. Online pay kar sakta hoon kya?", "नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?", "பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?", "can i pay by gpay?"]) expect(wantsPrepaid(t), t).toBe(true);
    for (const t of ["I don't have UPI, I'll pay cash", "online nahi, cash dunga", "kal shaam aao"]) expect(wantsPrepaid(t), t).toBe(false);
  });

  it("yes/no, including negated yes", () => {
    for (const t of ["Yes, correct", "Haan sahi hai", "हाँ, सही है", "ஆம், சரி", "ok", "ha", "👍", "no problem, go ahead", "பரவாயில்லை"]) expect(yesNo(t), t).toEqual({ yes: true, no: false });
    for (const t of ["no", "nahi", "sahi nahi hai", "not correct", "नहीं", "இல்லை", "galat hai"]) expect(yesNo(t).no, t).toBe(true);
  });

  it("bot, human and off-topic cues", () => {
    expect(isAskBot("Is this a bot?")).toBe(true);
    expect(isAskBot("Aap bot ho kya?")).toBe(true);
    expect(isAskBot("Are you coming tomorrow?")).toBe(false);
    expect(isAskHuman("I want to talk to a human")).toBe(true);
    expect(isAskHuman("kisi insaan se baat karao")).toBe(true);
    expect(isAskHuman("Sorry I missed the call")).toBe(false);
    for (const t of ["What is the cricket score today?", "Can you recommend a good phone?", "Ek accha phone batao", "आज मैच कौन जीता?", "இன்று மேட்ச் யார் ஜெயித்தார்?"]) expect(isOffTopic(t), t).toBe(true);
    expect(isOffTopic("Sorry phone band tha")).toBe(false);
  });

  it("an off-topic question does not leak 'today' into a delivery slot", () => {
    const u = understand("What is the cricket score today?", { openQuestion: "slot", goal: "reattempt" });
    expect(u.day).toBeNull();
    expect(u.offTopic).toBe(true);
    const rain = understand("Is it going to rain today?", { openQuestion: "slot", goal: "reattempt" });
    expect(rain.day).toBeNull();
    expect(understand("Can you come today?", { openQuestion: "slot", goal: "reattempt" }).day).toEqual({ kind: "offset", offset: 0 });
  });
});

describe("address parsing", () => {
  it.each([
    ["The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038", "Flat 302, Shanti Apartments, Sector 21", "SBI ATM", "560038"],
    ["Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010", "Flat 302, Shanti Apartments, Sector 21", "Reliance Fresh", "226010"],
    ["Ghar ka number missing tha. House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021", "House 14, 2nd Cross, Kamaraj Nagar", "Hanuman temple", "411021"],
    ["House no is missing. Full address: B-17, Green Park Extension, landmark SBI ATM, 400021", "B-17, Green Park Extension", "SBI ATM", "400021"],
    ["पता गलत है। Plot 9, Lane 4, Shivaji Colony, Reliance Fresh के पास, पिनकोड 110016", "Plot 9, Lane 4, Shivaji Colony", "Reliance Fresh", "110016"],
    ["முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020", "B-17, Green Park Extension", "Hanuman temple", "600020"],
    ["Flat 302 Shanti Apartments Sector 21 near SBI ATM pincode 560038", "Flat 302 Shanti Apartments Sector 21", "SBI ATM", "560038"],
    ["address galat hai, House 14, 2nd Cross, Kamaraj Nagar, Hanuman temple ke paas, pin 41102", "House 14, 2nd Cross, Kamaraj Nagar", "Hanuman temple", "41102"],
    ["H.No. 45, 3rd Main, Jayanagar, landmark: Big Bazaar, pin 560011", "H.No. 45, 3rd Main, Jayanagar", "Big Bazaar", "560011"],
  ])("%s", (text, line1, landmark, pincode) => {
    expect(parseAddress(text)).toMatchObject({ line1, landmark, pincode });
  });

  it("finds the wrong 5-digit pincode so the engine can reject it", () => {
    expect(parseAddress("House no is missing. Full address: Flat 302, Shanti Apartments, Sector 21, landmark Government school, 40002").pincode).toBe("40002");
  });

  it("pincode extraction ignores phone numbers and house numbers", () => {
    expect(extractPincode("call 9876543210")).toBeNull();
    expect(extractPincode("+91 98765 43210 pin 560038")?.value).toBe("560038");
    expect(extractPincode("Flat 302, pin 411 021")?.value).toBe("411021");
    expect(extractPincode("Sorry, 411021 hai")?.value).toBe("411021");
    expect(extractPincode("மன்னிக்கவும், 641012")?.value).toBe("641012");
    expect(extractPincode("४११०२१", { short: true })?.value).toBe("411021");
  });

  it("line1 completeness needs a house number and a street", () => {
    expect(isCompleteLine1("Flat 302, Shanti Apartments, Sector 21")).toBe(true);
    expect(isCompleteLine1("கதவு எண் 5, காந்தி தெரு")).toBe(true);
    expect(isCompleteLine1("Flat 302")).toBe(false);
    expect(isCompleteLine1("Shanti Apartments, Sector 21")).toBe(false);
  });

  it("recognises address-shaped messages and not slot messages", () => {
    expect(looksLikeAddress("Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038")).toBe(true);
    expect(looksLikeAddress("kal shaam aa jao")).toBe(false);
    expect(looksLikeAddress("tomorrow evening please")).toBe(false);
  });
});

describe("calendar rules", () => {
  it("resolves requests against Sunday, the 3-day window and passed slots", () => {
    expect(resolveRequest(MON_10, 1, "evening")).toEqual({ ok: true, offset: 1, slot: "evening" });
    expect(resolveRequest(SAT_10, 1, "evening")).toEqual({ ok: false, problem: "sunday", suggestion: { offset: 2, slot: "evening" } });
    expect(resolveRequest(MON_10, 5, "morning")).toEqual({ ok: false, problem: "beyond_window", suggestion: { offset: 3, slot: "morning" } });
    expect(resolveRequest(MON_13, 0, "morning")).toEqual({ ok: false, problem: "slot_passed", suggestion: { offset: 1, slot: "morning" } });
    expect(resolveRequest(MON_13, 0, "afternoon")).toEqual({ ok: true, offset: 0, slot: "afternoon" });
    expect(resolveRequest(MON_10, -1, "morning")).toMatchObject({ ok: false, problem: "past_date" });
  });

  it("maps a day-of-month to an offset", () => {
    expect(offsetForDate(MON_10, 30, null)).toBe(2);
    expect(offsetForDate(MON_10, 2, 1)).toBe(5);
    expect(offsetForDate(MON_10, 27, null)).toBe(-1);
  });
});
