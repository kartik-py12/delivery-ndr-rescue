// Per-message language detection: script first (Tamil, Devanagari), then Romanised-Hindi markers.

import type { Lang } from "@/lib/brands/config";
import { countDevanagari, countTamil, latinTokens } from "./text";

// Romanised Hindi words that rarely appear in English messages. Ambiguous ones ("do", "to", "me",
// "hi", "main") are left out on purpose: "Please do deliver" must stay English.
const STRONG = new Set(
  (
    "hai hain hoon hun hu tha thi the? nahi nahin nhi nai kal parso parson parsoo aaj bhej bhejo bhejna bhejiye bhejdo " +
    "karo kar kardo karna karta karti karte karein kijiye dijiye chahiye chaiye theek thik haan haa ji bhaiya bhai bhaisaab " +
    "mein ko ka ki ke wapas vapas ghar galat sahi kya kyun kyu kyon kaun kab kahan kaise abhi toh lunga lungi lenge dena " +
    "pehle phir paas pass? batao bataiye accha acha achha ek mat band subah subha dopahar dopehar shaam sham raat wala wali " +
    "mujhe mera meri mere hum tum aap apna yaar paisa paise nakad matlab bolo raha rahi rahe gaya gayi jao jaana jayega " +
    "sakta sakti sakte liya diya kuch koi sab bahut bohot pata naam din baje baad agle agla agli somvar mangalvar budhvar " +
    "guruvar shukravar shanivar ravivar itvar pe se par wala hoga hogi aa aana aaiye aaye ab bilkul shukriya dhanyavad " +
    "namaste kripya krpya zaroor jaldi waqt samay bekaar bakwas pagal dimaag dimag jeeta jeeti chhoot chhut lelo dedo " +
    "aapka aapke aapki apka apke apki hamari hamara hamare humne yahan wahan jayenge denge lein likhiye bataiye badalna " +
    "rahega aayein chahenge milega isliye bhi lagta karke warna hisaab baare thoda kisi kabhi gali mohalla " +
    "karunga karungi karenge karega karegi dunga dungi doonga sochta sochti sochunga batata batati bataunga aaya aya wale vale wala"
  )
    .split(/\s+/)
    .filter((w) => w && !w.endsWith("?")),
);

// Roman-script Tamil words ("naalaiku evening varunga", "cash illa, online pay panren").
const ROMAN_TAMIL = new Set(
  (
    "illa illai venam vendam vendaam seri sari aama aamam naalai naalaiku naalaikku nalaiku inniki innaiku kaalai kaalaila " +
    "maalai madhiyam varunga vaanga vanga anupunga pannunga panren pannren pannuren irukken iruken irundhen veetla veetula " +
    "enakku enaku ungaluku ungalukku romba konjam sollunga solren theriyala paarunga parunga yosichu kudunga kodunga " +
    "mudiyala mudiyadhu marunaal saayangaalam iravu podunga anuppunga vandhu varala"
  ).split(/\s+/),
);

export interface LangGuess {
  lang: Lang | null; // null = too short to tell; keep the conversation's current language
  confidence: number;
}

export function hinglishMarkerCount(text: string): { markers: number; words: number } {
  const words = latinTokens(text).filter((t) => /[a-z]/.test(t));
  return { markers: words.filter((w) => STRONG.has(w)).length, words: words.length };
}

export function detectLanguage(text: string): LangGuess {
  const ta = countTamil(text);
  const hi = countDevanagari(text);
  if (ta >= 2 && ta >= hi) return { lang: "ta", confidence: 0.95 };
  if (hi >= 2) return { lang: "hi", confidence: 0.95 };
  const { markers, words } = hinglishMarkerCount(text);
  if (words === 0) return { lang: null, confidence: 0 };
  const taWords = latinTokens(text).filter((w) => ROMAN_TAMIL.has(w)).length;
  if (taWords >= 2 || (taWords >= 1 && taWords / words >= 0.3 && taWords > markers)) return { lang: "ta", confidence: taWords >= 2 ? 0.85 : 0.7 };
  if (markers >= 2 || (markers >= 1 && markers / words >= 0.2)) return { lang: "hinglish", confidence: markers >= 2 ? 0.9 : 0.7 };
  // "ok", "yes", "STOP", "Yes, correct": too short to switch language on.
  if (words <= 2) return { lang: null, confidence: 0.3 };
  return { lang: "en", confidence: words >= 4 ? 0.85 : 0.6 };
}
