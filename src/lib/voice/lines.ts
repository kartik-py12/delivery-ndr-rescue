// Fixed lines the voice channel needs on top of the chat templates: the call opening (which carries
// the AI disclosure), fillers, and polite exits. Same rules as the chat templates: polite forms,
// neutral "we", no gendered verbs. Hindi and Tamil wording needs a native speaker's pass before launch.

import type { Lang } from "@/lib/brands/config";
import { offerHelp, reasonSentence } from "@/lib/agent/templates";

export interface VoiceLines {
  filler: string;
  apiDown: string;
  stillThere: string;
  goodbyeSilence: string;
  goodbye: string;
  alreadyDone: string;
  withTeam: string;
}

// Why we are calling and what we'll do about it, said the way a person says it on the phone (the chat's
// reason sentence is a statement of fact; a caller who heard only "calling about your Kurta" asked
// "why do you need to come?", Kartik's test call 25 Dec). One short sentence: the opening has to stay
// under ~40 words with the AI and transcript notice and the first question. Neutral "we", no gendered
// verbs, nothing promised. Used in the opening and when the customer asks "why are you calling?".
const SPOKEN_REASON: Record<string, Partial<Record<Lang, string>>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: "Our courier couldn't reach you, so let's pick a new time.",
    hinglish: "Courier ki aapse baat nahi ho payi.",
    hi: "कूरियर की आपसे बात नहीं हो पाई।",
  },
  ADDRESS_ISSUE: {
    en: "Our courier couldn't find your address.",
    hinglish: "Courier ko aapka address nahi mila.",
    hi: "कूरियर को आपका पता नहीं मिला।",
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: "You'd asked us to bring it later.",
    hinglish: "Aapne ise baad mein mangwaya tha.",
    hi: "आपने इसे बाद में मँगवाया था।",
  },
  CUSTOMER_REFUSED: {
    en: "Our courier noted the delivery as declined.",
    hinglish: "Courier ke hisaab se delivery mana hui thi.",
    hi: "कूरियर के अनुसार डिलीवरी मना हुई थी।",
  },
  COD_NOT_READY: {
    en: "Our courier couldn't collect the cash.",
    hinglish: "Courier cash payment nahi le paaye.",
    hi: "कूरियर नकद भुगतान नहीं ले पाए।",
  },
};

/** The reason for the call in spoken form (Tamil: the chat sentence until a native speaker writes one). */
export function spokenReason(lang: Lang, reasonCode: string | null | undefined): string {
  const spoken = reasonCode ? SPOKEN_REASON[reasonCode]?.[lang] : undefined;
  if (spoken) return spoken;
  const why = reasonCode ? reasonSentence(lang, reasonCode) : "";
  return why || offerHelp(lang);
}

// Placeholder names a shipment sometimes carries; "Hello Guest" on a call sounds like a robot.
const NOT_A_NAME = /^(guest|customer|user|test|sir|madam|ma'?am|na|n\/a|unknown|none|null|-+)$/i;

/** The first name to greet with, or "" when the record has none worth saying. */
export function callName(raw: string | null | undefined): string {
  const first = (raw ?? "").trim().split(/\s+/)[0] ?? "";
  return first && !NOT_A_NAME.test(first) ? first : "";
}

/**
 * The call opening: one short utterance with who we are, the parcel and why we're calling, then the AI
 * disclosure and the transcript notice (both required on every call). With the first question it stays
 * near 40 words: Kartik's 25 Dec calls showed a long opening is where callers stop listening.
 */
export function openingLine(lang: Lang, p: { name: string; item: string; brand: string; reasonCode?: string | null }): string {
  const name = callName(p.name);
  const why = spokenReason(lang, p.reasonCode);
  switch (lang) {
    case "hinglish":
      return `Namaste${name ? ` ${name} ji` : ""}, Dellivery se call hai, aapke ${p.brand} wale ${p.item} ke liye. ${why} Main automated assistant hoon, call transcribe ho rahi hai.`;
    case "hi":
      return `नमस्ते${name ? ` ${name} जी` : ""}, Dellivery से कॉल है, आपके ${p.brand} वाले ${p.item} के लिए। ${why} मैं ऑटोमेटेड असिस्टेंट हूँ, कॉल ट्रांसक्राइब हो रही है।`;
    case "ta":
      return `வணக்கம்${name ? ` ${name}` : ""}, இது Dellivery-யின் தானியங்கி அழைப்பு, ${p.brand} நிறுவனத்தின் உங்கள் ${p.item} பற்றியது. ${why} இந்த அழைப்பின் எழுத்துப்படி சேமிக்கப்படுகிறது.`;
    default:
      return `Hi${name ? ` ${name}` : ""}, this is Dellivery calling about your ${p.item} from ${p.brand}. ${why} I'm an automated assistant, and this call is transcribed.`;
  }
}

const LINES: Record<Lang, VoiceLines> = {
  en: {
    filler: "Okay, one second.",
    apiDown: "Sorry, I'm having trouble on my side. Our team will follow up with you on chat.",
    stillThere: "Are you still there?",
    goodbyeSilence: "I'll let you go for now. You can reply on chat any time. Goodbye!",
    goodbye: "Thank you for your time. Goodbye!",
    alreadyDone: "Your delivery is already taken care of. Thank you, goodbye!",
    withTeam: "A member of our team is handling this now and will reach you on chat. Goodbye!",
  },
  hinglish: {
    filler: "Ji, ek second.",
    apiDown: "Sorry, abhi hamare system mein dikkat hai. Hamari team aapse chat par baat karegi.",
    stillThere: "Kya aap line par hain?",
    goodbyeSilence: "Abhi ke liye call rakhte hain. Aap kabhi bhi chat par reply kar sakte hain. Dhanyavaad!",
    goodbye: "Aapke samay ke liye dhanyavaad. Namaste!",
    alreadyDone: "Aapki delivery ka kaam ho chuka hai. Dhanyavaad, namaste!",
    withTeam: "Hamari team ab ise dekh rahi hai aur aapse chat par baat karegi. Namaste!",
  },
  hi: {
    filler: "जी, एक सेकंड।",
    apiDown: "माफ़ कीजिए, अभी हमारे सिस्टम में दिक्कत है। हमारी टीम आपसे चैट पर संपर्क करेगी।",
    stillThere: "क्या आप लाइन पर हैं?",
    goodbyeSilence: "अभी के लिए कॉल रखते हैं। आप कभी भी चैट पर जवाब दे सकते हैं। धन्यवाद!",
    goodbye: "आपके समय के लिए धन्यवाद। नमस्ते!",
    alreadyDone: "आपकी डिलीवरी का काम हो चुका है। धन्यवाद, नमस्ते!",
    withTeam: "हमारी टीम अब इसे देख रही है और आपसे चैट पर संपर्क करेगी। नमस्ते!",
  },
  ta: {
    filler: "ஒரு நிமிடம்.",
    apiDown: "மன்னிக்கவும், எங்கள் பக்கம் சிக்கல் உள்ளது. எங்கள் குழு உங்களை சாட்டில் தொடர்புகொள்ளும்.",
    stillThere: "நீங்கள் லைனில் இருக்கிறீர்களா?",
    goodbyeSilence: "இப்போதைக்கு அழைப்பை முடிக்கிறோம். எப்போது வேண்டுமானாலும் சாட்டில் பதிலளிக்கலாம். நன்றி!",
    goodbye: "உங்கள் நேரத்திற்கு நன்றி. வணக்கம்!",
    alreadyDone: "உங்கள் டெலிவரி ஏற்கனவே ஏற்பாடு செய்யப்பட்டுள்ளது. நன்றி, வணக்கம்!",
    withTeam: "எங்கள் குழு இப்போது இதைக் கவனித்து, உங்களை சாட்டில் தொடர்புகொள்ளும். வணக்கம்!",
  },
};

export function voiceLines(lang: Lang): VoiceLines {
  return LINES[lang];
}

/** The chat message that offers a call when the customer hasn't replied. */
export function callOfferMessage(lang: Lang, url: string): string {
  switch (lang) {
    case "hinglish":
      return `Baat karna aasaan lagega? Hamare automated assistant se ek chhoti si call ke liye yahan tap kijiye: ${url}`;
    case "hi":
      return `बात करना आसान लगेगा? हमारे ऑटोमेटेड असिस्टेंट से छोटी-सी कॉल के लिए यहाँ टैप करें: ${url}`;
    case "ta":
      return `பேசுவது எளிதாக இருக்குமா? எங்கள் தானியங்கி உதவியாளருடன் ஒரு சிறிய அழைப்புக்கு இங்கே தட்டவும்: ${url}`;
    default:
      return `Easier to talk? Tap here for a quick call with our automated assistant: ${url}`;
  }
}

/** Spoken in place of a link: the link itself is already in the customer's chat. */
export const LINK_IN_CHAT: Record<Lang, string> = {
  en: "I've sent you the link in a message.",
  hinglish: "Link aapko message mein bhej diya hai.",
  hi: "लिंक आपको मैसेज में भेज दिया है।",
  ta: "லிங்க் உங்களுக்கு மெசேஜில் அனுப்பப்பட்டுள்ளது.",
};
