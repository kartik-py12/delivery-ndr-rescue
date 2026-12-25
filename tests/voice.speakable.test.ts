import { describe, expect, it } from "vitest";
import { stripChatGreeting, toSpeakable } from "@/lib/voice/speakable";

describe("toSpeakable: English", () => {
  it("drops emoji and reads money as rupees", () => {
    expect(toSpeakable("Done! ✅ Please keep ₹649 ready for cash on delivery.", "en")).toBe("Done! Please keep 649 rupees ready for cash on delivery.");
    expect(toSpeakable("Pay ₹1,299 online 👍🏽", "en")).toBe("Pay 1299 rupees online");
    expect(toSpeakable("Only ₹1 left", "en")).toBe("Only 1 rupee left");
  });

  it("reads a relative day as the word and the weekday, any other day of the month as an ordinal word", () => {
    // "28 Dec" came out as "two eight December" on Kartik's test call (25 Dec).
    expect(toSpeakable("We'll deliver on Tuesday, 29 Dec (tomorrow), evening (4–8 PM). Shall I book it? Reply Yes to confirm, or tell me what to change.", "en")).toBe(
      "We'll deliver tomorrow, Tuesday, evening. Shall I book it? Say yes to confirm, or tell me what to change.",
    );
    expect(toSpeakable("Pick a day between Mon, 28 Dec and Wed, 30 Dec.", "en")).toBe("Pick a day between Monday the twenty-eighth and Wednesday the thirtieth.");
  });

  it("says a range this week by its weekdays: 'between tomorrow and Monday', 'kal se Monday tak'", () => {
    const fri = new Date("2026-12-25T13:50:00.000Z"); // Fri 25 Dec 19:20 IST
    expect(toSpeakable("Which day suits you, between Sat, 26 Dec and Mon, 28 Dec?", "en", { now: fri })).toBe("Which day suits you, between tomorrow and Monday?");
    expect(toSpeakable("Kaunsa din chalega, Sat, 26 Dec se Mon, 28 Dec tak?", "hinglish", { now: fri })).toBe("Kaunsa din chalega, kal se Monday tak?");
    expect(toSpeakable("कौन-सा दिन ठीक रहेगा, शनिवार, 26 दिसंबर से सोमवार, 28 दिसंबर तक?", "hi", { now: fri })).toBe("कौन-सा दिन ठीक रहेगा, कल से सोमवार तक?");
  });

  it("Hinglish and Hindi name a day this week by its weekday, never by digits after an English month", () => {
    const fri = new Date("2026-12-25T13:50:00.000Z");
    expect(toSpeakable("Confirm kar lein: delivery Monday, 28 Dec, shaam (4–8 baje) mein hogi.", "hinglish", { now: fri })).toBe("Confirm kar lein: delivery Monday, shaam mein hogi.");
    expect(toSpeakable("Theek hai, Saturday, 26 Dec (kal).", "hinglish", { now: fri })).toBe("Theek hai, kal, Saturday.");
    expect(toSpeakable("ठीक है, शनिवार, 26 दिसंबर (कल)।", "hi", { now: fri })).toBe("ठीक है, कल, शनिवार।");
  });

  it("drops the AWB on a call unless the customer asked for it, then reads it digit by digit", () => {
    expect(toSpeakable("your Tee from Snitch (AWB ending 4821)", "en")).toBe("your Tee from Snitch");
    expect(toSpeakable("Aapka order (Plum, AWB ...4E0B) aa gaya", "hinglish")).toBe("Aapka order, Plum, aa gaya");
    expect(toSpeakable("यह आपका Wakefit का Kurta है (AWB ...1011), डिलीवरी पर ₹399 देने हैं।", "hi")).toBe("यह आपका Wakefit का Kurta है, डिलीवरी पर 399 रुपये देने हैं।");
    const asked = { keepAwb: true };
    expect(toSpeakable("your Tee from Snitch (AWB ending 4821)", "en", asked)).toBe("your Tee from Snitch, A W B ending 4 8 2 1");
    expect(toSpeakable("your order from Plum (AWB ending 55D3), but", "en", asked)).toBe("your order from Plum, A W B ending 5 5 D 3, but");
    expect(toSpeakable("Aapka order (Plum, AWB ...4E0B)", "hinglish", asked)).toBe("Aapka order, Plum, A W B 4 E 0 B");
  });

  it("reads pincodes and phone numbers digit by digit", () => {
    expect(toSpeakable("Sorry, we don't deliver to pincode 560001 yet.", "en")).toBe("Sorry, we don't deliver to pincode 5 6 0 0 0 1 yet.");
    expect(toSpeakable("Call Dellivery support, 1800-123-4567.", "en")).toBe("Call Dellivery support, 1 8 0 0, 1 2 3, 4 5 6 7.");
  });

  it("does not spell out a six-digit amount", () => {
    expect(toSpeakable("Pay ₹125000 now", "en")).toBe("Pay 125000 rupees now");
  });

  it("turns a multi-line address read-back into one spoken sentence", () => {
    const reply = "Just to confirm, your new address is:\n12 MG Road, Flat 4B\nLandmark: SBI ATM\nBengaluru – 560001\nIs this correct? Reply Yes to confirm, or tell me what to change.";
    expect(toSpeakable(reply, "en")).toBe("Just to confirm, that's 12 MG Road, Flat 4B, near SBI ATM, Bengaluru 5 6 0 0 0 1. Is that right?");
    const none = "Just to confirm, your new address is:\n12 MG Road, Flat 4B\nLandmark: none\nBengaluru – 560001\nIs this correct? Reply Yes to confirm, or tell me what to change.";
    expect(toSpeakable(none, "en")).toBe("Just to confirm, that's 12 MG Road, Flat 4B, Bengaluru 5 6 0 0 0 1. Is that right?");
  });

  it("never says one word twice in a row when two chat verbs both become 'say'", () => {
    expect(toSpeakable("நன்றி! தயவுசெய்து அருகிலுள்ள அடையாளம் (இல்லையென்றால் 'அடையாளம் இல்லை' என்று எழுதுங்கள்) அனுப்புங்கள்.", "ta")).toBe(
      "நன்றி! தயவுசெய்து அருகிலுள்ள அடையாளம், இல்லையென்றால் அடையாளம் இல்லை என்று சொல்லுங்கள்.",
    );
  });

  it("replaces chat-only instructions and tap hints", () => {
    expect(toSpeakable("Please send your full address: house/flat no. and street, and the 6-digit pincode.", "en")).toBe(
      "Please tell me your full address: house or flat number and street, and the 6 digit pincode.",
    );
    expect(toSpeakable("Shall I switch it? (Yes / No)", "en")).toBe("Shall I switch it?");
    expect(toSpeakable("a nearby landmark (or reply 'no landmark')", "en")).toBe("a nearby landmark, or say no landmark");
  });

  it("never reads a link aloud: it says the link is in the chat", () => {
    expect(toSpeakable("Done! ✅ Payment switched.\nPay here: https://pay.example.com/abc?x=1", "en")).toBe("Done! Payment switched. I've sent you the link in a message.");
  });

  it("strips markdown", () => {
    expect(toSpeakable("**Done** — `booked`", "en")).toBe("Done, booked");
  });
});

describe("toSpeakable: Hindi, Hinglish, Tamil", () => {
  it("keeps Devanagari and uses Hindi number words", () => {
    expect(toSpeakable("नमस्ते Priya जी! 🙏 आपके Tee (AWB …4821) के लिए ₹649 का नकद भुगतान नहीं हो पाया।", "hi", { keepAwb: true })).toBe(
      "नमस्ते Priya जी! आपके Tee, A W B 4 8 2 1, के लिए 649 रुपये का नकद भुगतान नहीं हो पाया।",
    );
    expect(toSpeakable('क्या यह सही है? पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।', "hi")).toBe("क्या यह सही है? पुष्टि के लिए हाँ बोलें, या बताइए क्या बदलना है।");
    expect(toSpeakable("शाम (4–8 बजे)", "hi")).toBe("शाम");
    expect(toSpeakable('क्या बदल दें? ("हाँ" / "नहीं")', "hi")).toBe("क्या बदल दें?");
    expect(toSpeakable("गली/फ़्लैट नंबर", "hi")).toBe("गली या फ़्लैट नंबर");
  });

  it("speaks Hinglish instructions", () => {
    expect(toSpeakable("Please apna address bhej dijiye: house/flat number. Haan likhiye.", "hinglish")).toBe("Please apna address bata dijiye: house ya flat number. Haan boliye.");
    expect(toSpeakable("₹649 ka cash payment. Switch kar dein? (Haan / Nahi)", "hinglish")).toBe("649 rupaye ka cash payment. Switch kar dein?");
    expect(toSpeakable("shaam (4–8 baje)", "hinglish")).toBe("shaam");
  });

  it("keeps Tamil script, including the accusative after an amount", () => {
    expect(toSpeakable('₹649-ஐ ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? மாற்ற "ஆம்" என்று பதிலளியுங்கள்.', "ta")).toBe(
      "649 ரூபாயை ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? மாற்ற ஆம் என்று சொல்லுங்கள்.",
    );
    expect(toSpeakable("மாலை (4–8 மணி)", "ta")).toBe("மாலை");
    expect(toSpeakable("பின்கோடு 600001", "ta")).toBe("பின்கோடு 6 0 0 0 0 1");
  });

  it("leaves Indic joiners inside words alone", () => {
    const word = "क्\u200Dया"; // a ZWJ inside a Devanagari word
    expect(toSpeakable(word, "hi")).toBe(word);
  });

  it("localises the link line", () => {
    expect(toSpeakable("यहाँ भुगतान करें: https://x.example/p", "hi")).toBe("लिंक आपको मैसेज में भेज दिया है।");
    expect(toSpeakable("இங்கே செலுத்துங்கள்: https://x.example/p", "ta")).toBe("லிங்க் உங்களுக்கு மெசேஜில் அனுப்பப்பட்டுள்ளது.");
  });
});

describe("stripChatGreeting", () => {
  it("removes the chat greeting and intro so the call opening isn't doubled", () => {
    expect(stripChatGreeting("Hi Priya! 👋 This is Dellivery. Our courier couldn't find your address.")).toBe("Our courier couldn't find your address.");
    expect(stripChatGreeting("Hello Priya, This is Dellivery. Our courier tried.")).toBe("Our courier tried.");
    expect(stripChatGreeting("नमस्ते Priya जी! 🙏 यह Dellivery की ओर से संदेश है। आपका पार्सल")).toBe("आपका पार्सल");
    expect(stripChatGreeting("வணக்கம் Priya! 🙏 இது Dellivery-யிலிருந்து வரும் செய்தி. உங்கள் பார்சல்")).toBe("உங்கள் பார்சல்");
  });

  it("leaves a message without a greeting unchanged", () => {
    expect(stripChatGreeting("Just to confirm: we'll deliver tomorrow.")).toBe("Just to confirm: we'll deliver tomorrow.");
  });
});
