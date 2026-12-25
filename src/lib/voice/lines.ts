// Fixed lines the voice channel needs on top of the chat templates: the call opening (which carries
// the AI disclosure), fillers, and polite exits. Same rules as the chat templates: polite forms,
// neutral "we", no gendered verbs. Hindi and Tamil wording needs a native speaker's pass before launch.

import type { Lang } from "@/lib/brands/config";

export interface VoiceLines {
  filler: string;
  apiDown: string;
  stillThere: string;
  goodbyeSilence: string;
  goodbye: string;
  alreadyDone: string;
  withTeam: string;
}

export function openingLine(lang: Lang, p: { name: string; item: string; brand: string }): string {
  const name = p.name.trim();
  switch (lang) {
    case "hinglish":
      return `Namaste${name ? ` ${name} ji` : ""}, yeh Dellivery ki automated call hai, aapke ${p.brand} wale ${p.item} ke baare mein. Is call ka transcript save kiya ja raha hai.`;
    case "hi":
      return `नमस्ते${name ? ` ${name} जी` : ""}, यह Dellivery की ऑटोमेटेड कॉल है, आपके ${p.brand} वाले ${p.item} के बारे में। इस कॉल का ट्रांसक्रिप्ट सेव किया जा रहा है।`;
    case "ta":
      return `வணக்கம்${name ? ` ${name}` : ""}, இது Dellivery-யின் தானியங்கி அழைப்பு, ${p.brand} நிறுவனத்தின் உங்கள் ${p.item} பற்றியது. இந்த அழைப்பின் எழுத்துப்படி சேமிக்கப்படுகிறது.`;
    default:
      return `Hello${name ? ` ${name}` : ""}, this is Dellivery's automated assistant, calling about your ${p.item} from ${p.brand}. This call is transcribed for our records.`;
  }
}

// Why we are calling, said right after the opening: a caller who hears only "calling about your
// Kurta" asks "why do you need to come?" (Kartik's test call, 25 Dec).
const REASON_LINE: Record<string, Record<Lang, string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: "Our courier came to deliver it but couldn't reach you.",
    hinglish: "Hamare courier deliver karne aaye the, par aapse baat nahi ho payi.",
    hi: "हमारे कूरियर डिलीवरी के लिए आए थे, पर आपसे बात नहीं हो पाई।",
    ta: "எங்கள் கூரியர் டெலிவரி செய்ய வந்தார், ஆனால் உங்களைத் தொடர்புகொள்ள முடியவில்லை.",
  },
  ADDRESS_ISSUE: {
    en: "Our courier couldn't find your address.",
    hinglish: "Hamare courier ko aapka address nahi mila.",
    hi: "हमारे कूरियर को आपका पता नहीं मिला।",
    ta: "எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை.",
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: "You asked us to deliver it later.",
    hinglish: "Aapne delivery baad mein karne ko kaha tha.",
    hi: "आपने डिलीवरी बाद में करने को कहा था।",
    ta: "டெலிவரியை பிறகு செய்யச் சொன்னீர்கள்.",
  },
  CUSTOMER_REFUSED: {
    en: "Our courier noted that the delivery was refused.",
    hinglish: "Courier ne note kiya ki delivery lene se mana kiya gaya.",
    hi: "कूरियर ने बताया कि डिलीवरी लेने से मना किया गया।",
    ta: "டெலிவரி மறுக்கப்பட்டதாக கூரியர் குறிப்பிட்டுள்ளார்.",
  },
  COD_NOT_READY: {
    en: "Our courier came, but the cash payment couldn't be made.",
    hinglish: "Courier aaye the, par cash payment nahi ho paya.",
    hi: "कूरियर आए थे, पर नकद भुगतान नहीं हो पाया।",
    ta: "கூரியர் வந்தார், ஆனால் பணம் செலுத்த முடியவில்லை.",
  },
};

export function reasonLine(lang: Lang, reasonCode: string | null): string {
  return (reasonCode && REASON_LINE[reasonCode]?.[lang]) || "";
}

const LINES: Record<Lang, VoiceLines> = {
  en: {
    filler: "One moment, please.",
    apiDown: "Sorry, I'm having trouble on my side. Our team will follow up with you on chat.",
    stillThere: "Are you still there?",
    goodbyeSilence: "I'll let you go for now. You can reply on chat any time. Goodbye!",
    goodbye: "Thank you for your time. Goodbye!",
    alreadyDone: "Your delivery is already taken care of. Thank you, goodbye!",
    withTeam: "A member of our team is handling this now and will reach you on chat. Goodbye!",
  },
  hinglish: {
    filler: "Ek second.",
    apiDown: "Sorry, abhi hamare system mein dikkat hai. Hamari team aapse chat par baat karegi.",
    stillThere: "Kya aap line par hain?",
    goodbyeSilence: "Abhi ke liye call rakhte hain. Aap kabhi bhi chat par reply kar sakte hain. Dhanyavaad!",
    goodbye: "Aapke samay ke liye dhanyavaad. Namaste!",
    alreadyDone: "Aapki delivery ka kaam ho chuka hai. Dhanyavaad, namaste!",
    withTeam: "Hamari team ab ise dekh rahi hai aur aapse chat par baat karegi. Namaste!",
  },
  hi: {
    filler: "एक पल रुकिए।",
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
  en: "I've sent the link in your chat.",
  hinglish: "Link aapki chat mein bhej diya hai.",
  hi: "लिंक आपकी चैट में भेज दिया है।",
  ta: "லிங்க் உங்கள் சாட்டில் அனுப்பப்பட்டுள்ளது.",
};
