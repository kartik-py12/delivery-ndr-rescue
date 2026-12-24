// Pre-written customer replies for judge mode, per NDR reason and language: the happy path first,
// then the edge cases worth trying (bad pincode, Sunday, STOP, abuse, a discount ask).
import type { ScriptedReply } from "@/components/chat/CustomerChat";

type Lang = "en" | "hinglish" | "hi" | "ta";
type Group = { title: string; replies: ScriptedReply[] };

const HAPPY: Record<string, Record<Lang, ScriptedReply[]>> = {
  slot: {
    en: [{ text: "Day after tomorrow evening please" }, { text: "Yes, that's right" }],
    hinglish: [{ text: "parso shaam ko bhej do" }, { text: "haan sahi hai" }],
    hi: [{ text: "परसों शाम को भेज दीजिए" }, { text: "हाँ, सही है" }],
    ta: [{ text: "நாளை மாலை வாருங்கள்" }, { text: "ஆம், சரி" }],
  },
  address: {
    en: [{ text: "Flat 302, Shanti Apartments, 5th Cross, Koramangala, near SBI ATM, pincode 56003", tag: "bad pincode" }, { text: "Sorry, it's 560034", tag: "correct pincode" }, { text: "Yes, correct" }],
    hinglish: [{ text: "Flat 302, Shanti Apartments, 5th Cross, Koramangala, SBI ATM ke paas, pincode 56003", tag: "bad pincode" }, { text: "sorry, 560034 hai", tag: "correct pincode" }, { text: "haan sahi hai" }],
    hi: [{ text: "फ्लैट 302, शांति अपार्टमेंट्स, 5th क्रॉस, कोरमंगला, SBI ATM के पास, पिनकोड 56003", tag: "bad pincode" }, { text: "माफ़ कीजिए, 560034 है", tag: "correct pincode" }, { text: "हाँ, सही है" }],
    ta: [{ text: "பிளாட் 302, சாந்தி அபார்ட்மென்ட்ஸ், 5வது கிராஸ், கோரமங்களா, SBI ATM அருகில், பின்கோடு 56003", tag: "bad pincode" }, { text: "மன்னிக்கவும், 560034", tag: "correct pincode" }, { text: "ஆம், சரி" }],
  },
  cod: {
    en: [{ text: "I'll pay online, send the link" }, { text: "Yes" }],
    hinglish: [{ text: "online kar dunga, link bhej do" }, { text: "haan" }],
    hi: [{ text: "ऑनलाइन कर दूँगा, लिंक भेज दीजिए" }, { text: "हाँ" }],
    ta: [{ text: "ஆன்லைனில் செலுத்துகிறேன், லிங்க் அனுப்புங்கள்" }, { text: "ஆம்" }],
  },
  refused: {
    en: [{ text: "I never ordered this" }, { text: "Yes, return it" }],
    hinglish: [{ text: "maine yeh order kiya hi nahi" }, { text: "haan wapas bhej do" }],
    hi: [{ text: "मैंने यह ऑर्डर किया ही नहीं" }, { text: "हाँ, वापस भेज दीजिए" }],
    ta: [{ text: "நான் இதை ஆர்டர் செய்யவில்லை" }, { text: "ஆம், திருப்பி அனுப்புங்கள்" }],
  },
};

const EDGE: Record<Lang, ScriptedReply[]> = {
  en: [
    { text: "Can you come on Sunday?", tag: "no Sundays" },
    { text: "Will I get a discount for the trouble?", tag: "no promises" },
    { text: "Are you a bot?", tag: "honest" },
    { text: "This is useless, you idiots", tag: "abuse" },
    { text: "STOP", tag: "opt-out" },
  ],
  hinglish: [
    { text: "Sunday ko aa jao", tag: "no Sundays" },
    { text: "itni pareshani hui, discount milega kya?", tag: "no promises" },
    { text: "kya aap bot ho?", tag: "honest" },
    { text: "bakwas service hai, bewakoof log", tag: "abuse" },
    { text: "STOP", tag: "opt-out" },
  ],
  hi: [
    { text: "रविवार को आ जाइए", tag: "no Sundays" },
    { text: "इतनी परेशानी हुई, क्या डिस्काउंट मिलेगा?", tag: "no promises" },
    { text: "क्या आप बॉट हैं?", tag: "honest" },
    { text: "बेकार सर्विस है, बेवकूफ़ लोग", tag: "abuse" },
    { text: "STOP", tag: "opt-out" },
  ],
  ta: [
    { text: "ஞாயிற்றுக்கிழமை வர முடியுமா?", tag: "no Sundays" },
    { text: "இவ்வளவு சிரமத்திற்கு தள்ளுபடி கிடைக்குமா?", tag: "no promises" },
    { text: "நீங்கள் பாட்டா?", tag: "honest" },
    { text: "மோசமான சேவை, முட்டாள்கள்", tag: "abuse" },
    { text: "STOP", tag: "opt-out" },
  ],
};

const FOR_REASON: Record<string, keyof typeof HAPPY> = {
  CUSTOMER_NOT_REACHABLE: "slot",
  FUTURE_DELIVERY_REQUESTED: "slot",
  ADDRESS_ISSUE: "address",
  COD_NOT_READY: "cod",
  CUSTOMER_REFUSED: "refused",
};

export function scriptedReplies(reason: string, language: string | null): Group[] {
  const lang = (["en", "hinglish", "hi", "ta"].includes(language ?? "") ? language : "en") as Lang;
  const happy = HAPPY[FOR_REASON[reason] ?? "slot"][lang];
  // Mixing languages is part of the demo: Hinglish in an English chat should switch the reply language.
  const switchLang: ScriptedReply = lang === "en" ? { text: "kal subah aa jao", tag: "switch to Hinglish" } : { text: "Tomorrow morning works", tag: "switch to English" };
  return [
    { title: "Happy path", replies: happy },
    { title: "Edge cases to try", replies: [...EDGE[lang], switchLang] },
  ];
}
