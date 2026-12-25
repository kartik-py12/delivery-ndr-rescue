// Intent cues in English, Hinglish, Hindi and Tamil. Each detector is a plain predicate so the
// engine can combine them with an explicit priority order (opt-out > abuse > human > ...).

import { NA, NB } from "./text";

const L = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
/** Lowercase text with punctuation turned into spaces, for whole-message checks. */
const bare = (s: string) => L(s).replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim();

function any(text: string, res: RegExp[]): boolean {
  return res.some((r) => r.test(text));
}

const w = (alts: string) => new RegExp(`${NB}(?:${alts})${NA}`, "iu");

// ---------- opt-out ----------
const OPT_OUT_WHOLE = /^(please |pls |plz )?(stop|unsubscribe|unsub|opt ?out|optout|stop all|stop it|end|band karo|ஸ்டாப்|स्टॉप)( please| pls| plz| now| it| messaging| messages| this)*$/iu;
const OPT_OUT: RegExp[] = [
  /\b(stop|quit|cease|no more)\s+(messag\w*|msg\w*|sending|texting|spamming|contacting|whatsapp\w*|these (messages|texts)|sms|texts?)\b/i,
  /\bunsubscribe\b|\bopt[\s-]?out\b|\bopt me out\b/i,
  /\b(don'?t|do not|dont|never)\s+(message|msg|text|contact|whatsapp|sms)\s*(me|again|anymore|here)\b/i,
  /\b(message|msg|messages|msgs|sms|whatsapp)\s+(mat|na|nahi|mt)\s+(bhejo|bhejiye|bhejna|bhejen|bhejein|karo|kijiye|karna)\b/i,
  /\b(bhejna|messages?|msgs?|sms)\s+band\s+(karo|kar do|kardo|kijiye|kar dijiye|karein)\b/i,
  /\bmat bhejo\b|\bmessage band\b/i,
  /(मैसेज|मेसेज|संदेश|एसएमएस)\s*(मत|ना|न)\s*(भेजो|भेजिए|भेजें|भेजना|करो|कीजिए)/u,
  /(भेजना|मैसेज|मेसेज|संदेश)\s*बंद\s*(करो|करें|कीजिए|कर दो|कर दीजिए)/u,
  /अनसब्सक्राइब/u,
  /(மெசேஜ\S*|செய்தி\S*)\s*(இனி\s*)?(அனுப்ப\s*)?(வேண்டாம்|அனுப்பாதீர்கள்|அனுப்பாதே|அனுப்பாதீங்க)/u,
  /மெசேஜ்\s*அனுப்புவதை\s*நிறுத்து/u,
  // "मैसेज मत करना", and a call opt-out only with "again / ever" ("abhi call mat karo" is "not now").
  /(मैसेज|मेसेज|संदेश)\s*(मत|ना|न)\s*करना/u,
  /(दोबारा|फिर\s*से|कभी|आगे\s*से)\s*(कॉल|फ़ोन|फोन|मैसेज|मेसेज)\s*(मत|ना|न)\s*(करना|करो|कीजिए|करें)/u,
  /\b(dobara|dubara|phir\s+se|fir\s+se|kabhi|aage\s+se)\s+(call|phone|message|msg)\s+(mat|na|nahi)\s+(karna|karo|kijiye|karein)\b/i,
  /\b(don'?t|do not|dont|never)\s+(call|phone|ring)\s+(me\s+)?(again|anymore|ever)\b|\bnever\s+call\s+me\b/i,
  /(இனிமே|இனிமேல்|இனி)\s*(கால்|போன்|மெசேஜ்)\S*\s*(பண்ணாதீங்க|பண்ணாதே|செய்யாதீர்கள்|பண்ண\s*வேண்டாம்)/u,
];
export function isOptOut(text: string): boolean {
  return OPT_OUT_WHOLE.test(bare(text)) || any(L(text), OPT_OUT);
}

// ---------- abuse ----------
const ABUSE: RegExp[] = [
  w("idiot|idiots|stupid|useless|worst|nonsense|rubbish|bloody|damn|fool|fools|moron|morons|pathetic|crap|bastard|bastards|fuck|fucking|f\\*+k|wtf|bullshit|dumb|shameless|disgusting|hopeless"),
  /\bgo to hell\b|\bshut up\b|\bwasting my time\b|\bwaste of time\b|\bget lost\b|\b(are|r)\s+(you|u)\s+(mad|crazy|nuts|insane|deaf)\b/i,
  w("pagal|bekaar|bekar|bakwas|bakwaas|chutiya|chutiye|kamina|kamine|ullu|gadha|gadhe|nalayak|saala|saale|harami|kutte|bevkoof|bewkoof|bewakoofi|ghatiya|faltu|nikamme|nikamma"),
  /dimaa?g\s+(mat\s+)?(kharab|khao|kha\s+rahe)|pareshan\s+mat\s+karo|tang\s+mat\s+karo|bhaad\s+mein\s+jao/i,
  /बेकार|पागल|बकवास|बेवकूफ़?|मूर्ख|गधे|नालायक|कमीने|घटिया|फालतू|निकम्मे|परेशान\s*मत\s*करो|दिमाग\s*मत\s*खाओ|तंग\s*मत\s*करो|भाड़\s*में\s*जाओ/u,
  /பயனற்ற|முட்டாள்|மோசமான|லூசு|கேவலம்|தொல்லை\s*செய்யாதீர்கள்|தொல்லை\s*பண்ணாதீங்க|நாசமா|அறிவில்லை|மடையன்/u,
];
// "Bakwas service", "useless service", "ghatiya delivery": an insult to the service is a complaint about
// us, not abuse at a person. It is taken out before the abuse check and counted as a complaint.
const SERVICE_INSULT = /\b(bakwas|bakwaas|bekaar|bekar|ghatiya|faltu|useless|worst|pathetic|rubbish|hopeless|nonsense|terrible|bad)\s+(service|delivery|courier|company|system)\b|\b(service|delivery|courier)\s+(is\s+|hai\s+|bhi\s+)?(so\s+|itni\s+|bahut\s+)?(bakwas|bakwaas|bekaar|bekar|ghatiya|faltu|useless|worst|pathetic|rubbish|hopeless)\b|(बकवास|बेकार|घटिया|फालतू)\s*(सर्विस|सेवा|डिलीवरी|कूरियर)|(सर्विस|सेवा|डिलीवरी)\s*(है\s*)?(बहुत\s*)?(बकवास|बेकार|घटिया)/giu;
// Only next to a real complaint ("third time, bakwas service"): a bare "bakwas service hai tumhari" as
// the whole reply stays an insult (closed politely, as the handwritten set expects).
const withoutServiceInsult = (t: string) => (any(t, COMPLAINT) || neverRefused(t) ? t.replace(SERVICE_INSULT, " ") : t);
export function insultsService(text: string): boolean {
  return new RegExp(SERVICE_INSULT.source, "iu").test(L(text));
}

export function isAbuse(text: string, brand?: string): boolean {
  let t = withoutServiceInsult(L(text));
  // "Bewakoof" is also a brand name: don't read the brand as an insult.
  if (brand) t = t.split(brand.toLowerCase()).join(" ");
  return any(t, ABUSE) || any(t, SEVERE_ABUSE) || (/\bbewakoof\b/i.test(t) && !(brand ?? "").toLowerCase().includes("bewakoof"));
}

// How bad the abuse is decides what the agent does with it:
//  - severe: sexual content, threats, slurs, strong profanity at a person -> close politely;
//  - dismissive: an insult that also says "leave me alone" (stop wasting my time, dimaag mat khao,
//    go to hell) -> close politely, the customer asked us to go;
//  - mild: frustration aimed at the bot (dumb, stupid, bakwas, pagal hai kya, WTF) -> apologise once
//    and carry on; only the third abusive turn closes.
const SEVERE_ABUSE: RegExp[] = [
  w("fuck you|fuck off|fuck u|motherfucker|motherfucking|bastard|bastards|bitch|bitches|son of a bitch|asshole|arsehole|dickhead|slut|whore|cunt|retard|nigga|nigger"),
  w("chutiya|chutiye|chutiyo|chutia|madarchod|madarchodd|maderchod|behenchod|bhenchod|bhanchod|benchod|bhosdi|bhosdike|bhosdiwale|bsdk|gandu|gaandu|gaand|randi|randwa|harami|haramkhor|haramzada|haramzade|kutte|kutta|kutiya|lund|lauda|lavda|loda|jhaant|chamar|bhangi|katua|katwa|chinki|thevidiya|thevudiya|punda|pundai|oombu|koothi"),
  /\b(i('ll| will)|we('ll| will))\s+(kill|beat|hurt|find)\s+(you|u)\b|\bkill\s+(you|u)\b|\b(maar|mar)\s+(dunga|denge|dalunga|daalunga|dungi)\b|\bjaan\s+se\s+maar\b/i,
  /\b(sex|sexy|nude|nudes|boobs|horny|sleep with me|send (me )?(pics|photos))\b/i,
  /चूतिया|चुतिया|मादरचोद|बहनचोद|भेनचोद|भोसड़ी|भोसडी|गांडू|गांड|रंडी|हरामी|हरामज़ादे|हरामजादे|कुत्ते|कुत्ता|कुतिया|लौड़ा|लोडा|जान\s*से\s*मार|मार\s*(दूंगा|दूँगा|डालूंगा|देंगे)/u,
  /தேவடியா|தேவிடியா|புண்ட|ஓத்த|ஓம்மால|கூதி|சுன்னி|கொன்னுடுவேன்|கொன்று\s*விடுவேன்/u,
];
const DISMISSIVE: RegExp[] = [
  /\bgo to hell\b|\bshut up\b|\bwasting my time\b|\bwaste of time\b|\bget lost\b|\bleave me alone\b|\bdon'?t (disturb|bother|irritate) me\b|\bstop (calling|messaging|bothering|irritating)\b/i,
  /dimaa?g\s+(mat\s+)?(kharab|khao|kha\s+rahe)|pareshan\s+mat\s+karo|tang\s+mat\s+karo|bhaad\s+mein\s+jao|\bbaar\s+baar\s+(message|msg|call|phone)\w*\s+(kyu|kyun|kyon|mat)\b/i,
  /परेशान\s*मत\s*करो|दिमाग\s*मत\s*खाओ|तंग\s*मत\s*करो|भाड़\s*में\s*जाओ|बार\s*बार\s*(मैसेज|कॉल|फ़ोन|फोन)\s*(क्यों|मत)/u,
  /தொல்லை\s*செய்யாதீர்கள்|தொல்லை\s*பண்ணாதீங்க|நாசமா/u,
];
export type AbuseLevel = "severe" | "dismissive" | "mild";

/** null when the message holds no abuse the rules know. */
export function abuseLevel(text: string, brand?: string): AbuseLevel | null {
  let t = withoutServiceInsult(L(text));
  if (brand) t = t.split(brand.toLowerCase()).join(" ");
  if (any(t, SEVERE_ABUSE)) return "severe";
  if (!isAbuse(text, brand)) return null;
  if (any(t, DISMISSIVE)) return "dismissive";
  return "mild";
}

// ---------- discount / refund / compensation ----------
const DISCOUNT: RegExp[] = [
  w("discount|discounts|disc|coupon|coupons|cashback|cash back|refund|refunds|compensation|compensate|money back|freebie|chhoot|chhut|sasta|paise wapas|paisa wapas|paise vapas|paisa vapas|paise waapas"),
  /\d+\s*%\s*(off|discount|kam)?/i,
  /\bfree (delivery|shipping|gift|item)\b|\bfor free\b|\bdeliver(y)? free\b|\bwaive\b/i,
  /\b(price|rate|amount|paisa|paise)\s+(kam|less|reduce)\b|\bkam\s+(karo|kar do|kardo|kijiye)\b|\breduce (the )?(price|amount)\b/i,
  /छूट|डिस्काउंट|रिफंड|पैसे\s*वापस|पैसा\s*वापस|कैशबैक|मुफ़्त|मुफ्त|फ्री|कूपन|दाम\s*कम|कम\s*करो/u,
  /தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|ரீபண்ட்|பணம்\s*திரும்ப|பணத்தை\s*திரும்ப|கேஷ்பேக்|இலவச|ஆஃபர்|விலை\s*குறை/u,
];
export function isDiscountAsk(text: string): boolean {
  return any(L(text), DISCOUNT);
}

// ---------- bot / human ----------
const ASK_BOT: RegExp[] = [
  // "Are you a girl?", "tum ladki ho?": answered as what it is, an automated assistant (no gender, no flirting).
  /\b(are\s+you|r\s+u|you\s+are|u\s+r)\s+(a\s+)?(girl|boy|lady|woman|man|guy|female|male)\b|\b(ladki|ladka|aurat|mard)\s+(ho|hai|hain)\b/i,
  /(लड़की|लड़का|औरत|आदमी)\s*(हो|हैं|है)\s*(क्या)?\s*\?|क्या\s*(आप|तुम)\s*(लड़की|लड़का|औरत)/u,
  /பொண்ணா|பெண்ணா|ஆணா|பையனா/u,
  /\b(are you|r u|ru|is this|is it|am i (talking|chatting|speaking) (to|with)|you are|u r)\s+(an? |the )?(bot|robot|machine|ai|a\.i\.|human|real person|real human|person|computer|automated|chatbot|real)\b/i,
  /\b(bot|robot|machine|ai|chatbot|insaan|insan|human)\s+(ho|hai|h|hain|ho kya|hai kya)\b/i,
  /\bwho (is this|are you)\b/i,
  /बॉट|रोबोट|इंसान\s*(हो|हैं|है)|मशीन\s*(हो|है)|कौन\s*(हो|हैं|बोल)/u,
  /போட்|ரோபோ|மனிதரா|இயந்திரமா|மனுஷனா|யார்\s*(நீங்கள்|பேசுவது)/u,
];
export function isAskBot(text: string): boolean {
  return any(L(text), ASK_BOT);
}

const ASK_HUMAN: RegExp[] = [
  /\b(talk|speak|chat|connect|transfer)\s*(me\s+)?(to|with)\s+(a |an |some |the |your )?(human|person|agent|executive|representative|rep|someone|somebody|customer care|customer service|support|manager|real person|team)\b/i,
  /\b(want|need)\s+(a |to talk to a |to speak to a )?(human|agent|executive|real person)\b/i,
  /\b(call me|give me a call|call back|callback|call kar(o|do|iye|dijiye|wao|wa do)|phone kar(o|do|iye|dijiye))\b/i,
  /\b(insaan|insan|agent|executive|kisi|banda|aadmi)\s+se\s+baat\b/i,
  /(इंसान|एजेंट|किसी|आदमी|व्यक्ति)\s*से\s*बात|कॉल\s*(करो|कीजिए|करें)|फ़ोन\s*(करो|कीजिए)/u,
  /மனிதரிடம்|ஏஜென்ட்|யாரிடமாவது\s*பேச|கால்\s*(பண்ணுங்க|செய்யுங்கள்)|அழையுங்கள்/u,
  // 6: a senior, supervisor or manager ("get me your senior", "किसी सीनियर से बात कराओ").
  /\b(get|give|put|connect|transfer)\s+(me\s+)?(to\s+|with\s+)?(your|a|the|some)?\s*(senior|supervisor|manager|boss|superior|higher\s+authority|someone\s+senior)\b|\b(talk|speak)\s+(to|with)\s+(your|a|the)?\s*(supervisor|senior|boss|superior)\b|\b(senior|supervisor|manager|boss)\s+se\s+baat\b/i,
  /(सीनियर|मैनेजर|सुपरवाइज़र|सुपरवाइजर|बड़े\s*अधिकारी|अधिकारी)\s*से\s*बात/u,
  // 8: Tamil, spoken: "மனுஷங்க கிட்ட பேசணும்", "மேனேஜர் கிட்ட".
  /(மனுஷங்க|மனுஷன்|மனிதர்|ஆள்|மேனேஜர்|சீனியர்|அதிகாரி)\S*\s*(கிட்ட|கிட்டே|இடம்)\s*பேச|\b(manushanga|manushan|manager|senior)\s+kitta\s+pesa/iu,
];
// "Will the courier call me before coming?", "courier aane se pehle call karega na?": a question about
// the next attempt, answered honestly; not an ask to talk to a person.
const COURIER_CALL: RegExp[] = [
  /\b(?:will|would|does|do|can|could|should|is)\s+(?:the\s+|your\s+)?(?:courier|delivery\s*(?:guy|boy|person|man|agent|executive|partner)|rider|driver|he|she|they|someone|somebody)\s+(?:going\s+to\s+|be\s+)?(?:call|phone|ring|calling)\b/i,
  /\b(?:courier|delivery\s*(?:guy|boy|person))\s+(?:should|must|please|will|can)\s+call\b|\bcall\s+(?:me\s+)?(?:before|first\s+before)\s+(?:coming|delivering|delivery|arriving|he\s+comes|they\s+come)\b/i,
  /\b(?:aane|aate)\s+se\s+pehle\s+(?:call|phone)\b|\b(?:courier|delivery\s*(?:wala|vala|boy|guy)|banda)\b.*\b(?:call|phone)\s+(?:karega|karenge|karegi|kar\s+lega|kar\s+lenge|karta|karte)\b/i,
  /आने\s*से\s*पहले\s*(?:कॉल|फ़ोन|फोन)|(?:कूरियर|डिलीवरी\s*वाला).*(?:कॉल|फ़ोन|फोन)\s*(?:करेगा|करेंगे|करेगी)/u,
  /வருவதற்கு\s*முன்\S*\s*(?:கால்|போன்)|(?:கூரியர்|டெலிவரி)\S*.*(?:கால்|போன்)\s*(?:பண்ணுவாரா|பண்ணுவாங்களா|செய்வாரா|பண்ணுவாங்க)/u,
];

// "Is this a scam / fraud call?", "how do I know this is real?", "I won't give an OTP": a fair worry,
// answered with who we are, which parcel, and that this assistant never asks for an OTP or bank details.
const SCAM_WORRY: RegExp[] = [
  /\b(scam|scammer|fraud|fake\s+call|phishing|spam\s+call)\b|\bhow\s+(do|can|would)\s+i\s+know\s+(this|it|you)\b|\bis\s+(this|it)\s+(real|genuine|legit|legitimate|safe)\b|\b(otp|one[\s-]time\s+password)\b/i,
  /\b(fraud|froud|fake|nakli|naqli|dhokha|scam)\b|\basli\s+(hai|ho)\b/i,
  /फ्रॉड|फ़्रॉड|धोखा|धोखाधड़ी|नकली|फर्जी|फ़र्ज़ी|ओटीपी|\bOTP\b/iu,
  /மோசடி|ஃப்ராட்|ப்ராட்|போலி|ஏமாற்று|ஓடிபி|\bOTP\b/iu,
];
// "I'm driving, call me later", "abhi busy hoon, baad mein call karna", "बाद में कॉल करना": not now.
// A callback request for the desk (or, with a day in the same message, just the booking).
const CALL_LATER: RegExp[] = [
  /\b(call|ring|phone)\s+(me\s+)?(back\s+)?(later|after\s+some\s*time|in\s+(a\s+)?(bit|while|some\s+time)|tomorrow|in\s+the\s+evening)\b|\bcall\s+back\s+later\b|\b(i'?m|i\s+am)\s+(driving|busy|in\s+a\s+meeting|at\s+work)\b.*\b(later|call)\b/i,
  /\b(baad|bad)\s+(mein|me|mai)\s+(call|phone|baat)\s+(karna|karo|kijiye|karein|kar\s+lena|kar\s+lo)\b|\babhi\s+(busy|bizi|drive\s+kar\s+raha|gaadi\s+chala\s+raha)\b.*\b(baad|bad)\b/i,
  /बाद\s*में\s*(कॉल|फ़ोन|फोन|बात)\s*(करना|करो|कीजिए|करें|कर\s*लेना)|अभी\s*(बिज़ी|बिजी|व्यस्त|गाड़ी\s*चला)\S*.*बाद\s*में/u,
  /(அப்புறம்|அப்பறம்|பிறகு|அப்புறமா)\s*(கால்|போன்)\s*(பண்ணுங்க|செய்யுங்கள்|பண்ணுங்கள்)|பிறகு\s*அழையுங்கள்|\b(apram|aprom|appuram)\s+call\s+pannunga\b/iu,
];
export function wantsCallLater(text: string): boolean {
  return any(L(text), CALL_LATER);
}

// "Can you repeat?", "kya bola? phir se bolo", "awaaz nahi aa rahi", "மறுபடியும் சொல்லுங்க": say it again.
const REPEAT: RegExp[] = [
  /\b(repeat|say (that|it) again|come again|pardon|what did you say|didn'?t (catch|hear) (that|you|it)|didn'?t get (that|you)|(can'?t|cannot|couldn'?t) hear( you)?|not audible)\b/i,
  /\b(kya|kia) (bola|kaha|bole|kahe)\b|\b(phir|fir|dobara|dubara) se (bolo|boliye|bataiye|batao|bolna)\b|\b(dobara|dubara) (bolo|boliye)\b|\b(awaaz|awaz|aawaz) (nahi|nhi|nahin) (aa|aaa) (rahi|raha)\b|\bsunai (nahi|nhi) (de|diya|de raha|de rahi)\b/i,
  /क्या\s*(कहा|बोला|बोले)|(फिर|दोबारा)\s*से\s*(बोलिए|बोलो|बताइए|बताओ)|दोबारा\s*(बोलिए|बोलो)|आवाज़?\s*नहीं\s*आ\s*रही|सुनाई\s*नहीं/u,
  /மறுபடியும்\s*சொல்|திரும்ப\s*சொல்|என்ன\s*சொன்னீங்க|சத்தம்\s*கேட்கல|கேட்கல|கேட்கவில்லை/u,
];
export function wantsRepeat(text: string): boolean {
  return any(L(text), REPEAT);
}

// "Kitne baje aayega exactly?", "what time exactly will he come?": no exact time can be promised.
const EXACT_TIME: RegExp[] = [
  /\bexact(ly)?\s+(time|kab|kitne)\b|\bwhat\s+time\s+(exactly\s+)?(will|would|does|is)\s+(he|she|they|the\s+(courier|delivery\s*\w*)|it|delivery)\b|\bwhat\s+time\s+exactly\b/i,
  /\bkitne\s+baje\s+(aayega|aaega|ayega|aaenge|aayenge|aaoge|aaogi|pahunchega|aa\s+jayega)\b/i,
  /कितने\s*बजे\s*(आएगा|आएँगे|आयेंगे|आएंगे|आओगे|पहुँचेगा)/u,
  /எத்தனை\s*மணிக்கு\s*(வருவாங்க|வருவார்|வரும்|வருவீங்க)|சரியான\s*நேரம்/u,
];
export function asksExactTime(text: string): boolean {
  return any(L(text), EXACT_TIME);
}

export function isScamWorry(text: string): boolean {
  return any(L(text), SCAM_WORRY);
}

export function isCourierCallQuestion(text: string): boolean {
  return any(L(text), COURIER_CALL);
}

export function isAskHuman(text: string): boolean {
  const t = L(text);
  if (!any(t, ASK_HUMAN)) return false;
  // "Will the courier call me?": only an explicit ask for a person counts.
  if (isCourierCallQuestion(t)) return any(t, [ASK_HUMAN[0], ASK_HUMAN[1], ASK_HUMAN[3]]);
  // "you didn't even call me": in a complaint, only an explicit ask for a person counts.
  if (isComplaint(t)) return any(t, [ASK_HUMAN[0], ASK_HUMAN[1], ASK_HUMAN[3], ASK_HUMAN[4], ASK_HUMAN[5], ...ASK_HUMAN.slice(6)]) && !/\b(didn'?t|did not|never|not even|nobody|no one)\s+(even\s+)?(call|phone)/i.test(t);
  return true;
}

// ---------- greetings / thanks / status ----------
export function isGreeting(text: string): boolean {
  return /^(hi+|hello+|hey+|hii+|helo|namaste|namaskar|good (morning|afternoon|evening)|नमस्ते|नमस्कार|வணக்கம்|ஹாய்)[\s!.,]*$/iu.test(bare(text));
}
export function isThanks(text: string): boolean {
  return any(L(text), [w("thanks|thank you|thank u|thanku|thx|ty|tq|shukriya|dhanyavad|dhanyawad|dhanyavaad"), /धन्यवाद|शुक्रिया|நன்றி|🙏/u]);
}
export function isStatusQuestion(text: string): boolean {
  return any(L(text), [
    /\b(where is|status of|track|tracking|when will (it|my|the)|kab aayega|kab ayega|kahan hai|kaha hai)\b/i,
    /कब\s*आएगा|कहाँ\s*है|स्टेटस/u,
    /எப்போது\s*வரும்|எங்கே\s*இருக்கிறது|ஸ்டேட்டஸ்/u,
  ]);
}

// ---------- yes / no ----------
const YES_PHRASES = /\b(no problem|no issues?|no worries|koi baat nahi|koi dikkat nahi)\b|कोई बात नहीं|பரவாயில்லை|பிரச்சனை இல்லை/giu;
const YES: RegExp[] = [
  w("yes|yeah|yea|yep|yup|ya|yah|yess+|y|ok|okay|okk+|okie|k|kk|sure|correct|right|confirm|confirmed|done|fine|perfect|great|good|alright|absolutely|definitely|go ahead|proceed|book it|do it"),
  w("haan|han|haa|ha|hn|hnn|hanji|haanji|haan ji|ha ji|ji haan|jee|ji|theek|thik|thikk|sahi|bilkul|kar do|kardo|chalega|chalo|bhej do|book karo|book kar do"),
  // Whole words only: "कहां" (where) and "वहां" (there) contain "हां".
  /(?<![\p{L}\p{M}])(?:हाँजी|हांजी|हाँ|हां|हा)(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])जी(?![\p{L}\p{M}])|सही|ठीक|बिल्कुल|बिलकुल|कर दो|कर दीजिए|चलेगा/u,
  /ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|ஓக்கே|உறுதி|செய்யுங்கள்|சரியானது/u,
  // Roman-script Tamil.
  w("seri|sari|aama|aamaa|aamam|ama|okay da|pannunga|pannidunga|podunga"),
  /👍|✅|👌/u,
];
const NO: RegExp[] = [
  w("no|nope|nah|nahi|nahin|nhi|nai|na|not|wrong|incorrect|galat|mat"),
  /\b(don'?t|do not|dont|isn'?t|is not|not correct|not right)\b/i,
  /नहीं|नही|(?<![\p{L}\p{M}])ना(?![\p{L}\p{M}])|गलत|ग़लत|(?<![\p{L}\p{M}])मत(?![\p{L}\p{M}])/u,
  /இல்லை|தவறு|வேண்டாம்|இல்ல(?![\p{L}\p{M}])/u,
  w("illa|illai|venam|vendam|vendaam"),
  /👎|❌/u,
];
export function yesNo(text: string): { yes: boolean; no: boolean } {
  const t = L(text).replace(YES_PHRASES, " okay ");
  // "hmm sochta hu", "ok let me think": a hedge is never a yes, whatever yes-word it carries.
  if (isHedge(text)) return { yes: false, no: false };
  const yes = any(t, YES);
  const no = any(t, NO);
  // "sahi nahi hai", "not correct": a negated yes is a no.
  if (yes && no) return { yes: false, no: true };
  return { yes, no };
}

// ---------- hedge: "I'll think about it" ----------
// A hedge means "not yet". It never confirms anything and never counts as a no either: the agent
// gives the customer time and keeps the question open. Writes are blocked in a turn with a hedge.
const HEDGE: RegExp[] = [
  /\b(i'?ll|i will|let me|lemme|will|need to|have to|gotta|want to)\s+(think|decide|check|confirm|see|ask|discuss|talk)\b/i,
  /\bthink (about|over) it\b|\bnot sure\b|\bunsure\b|\bmaybe later\b|\bnot (right )?now\b|\b(get|come) back to you\b|\blet you know\b|\bgive me (some |a )?(time|minute|min|day|while)\b|\bhold on\b|\bconfused\b|\bdunno\b|\bidk\b|\bwill tell (you )?later\b|\blater\b.*\b(tell|decide|confirm|inform)\b/i,
  /\bsoch\w*\b|\bdekh(ta|ti|te|unga|ungi|enge|na padega)\b|\bdekh ke\b|\bdekhte hai\w*\b|\bbaad\s*(mein|me|mai)\s+(bata|bol|confirm|decide|soch)\w*|\bbata(ta|ti|unga|ungi|denge|dunga|dungi|ta hoon|ta hu)\b|\b(pata|pta)\s+(nahi|nhi|nahin)\b|\bshayad\b|\babhi (nahi|nhi) (bata|keh|bol)\w*|\btime (do|dijiye|chahiye)\b|\bconfirm kar(ke|ta|ti|unga)\b|\bpuch(h)?\s*(ke|kar|ta|ti|unga|na)\b/i,
  /सोच|देख(ता|ती|ते|ूँगा|ूंगा|ेंगे)|बाद\s*में\s*(बता|बोल|सोच)|बता(ता|ती|ऊँगा|ऊंगा|एंगे|ते)\s*(हूँ|हूं|हैं)?|पता\s*नहीं|शायद|पूछ\s*(के|कर|ता|ती|ूँगा)/u,
  /\byosi\w*|\b(apram|aprom|appuram|apuram)\s+(solren|solran|sollren|soldren|paakalam|pakalam)\b|\bpaa(k|kk)u?ren\b|\btheriyala\b|\b(kettu|kettutu|ketutu|kekkaren|ketkaren)\s+(solren|solran|sollren|soldren)\b|\bwait\s+pann\w*|கேட்டு\s*சொல்|யோசி|அப்புறம்\s*(சொல்|பார்)|பார்க்கிறேன்|தெரியல|தெரியவில்லை/iu,
];
/** A bare "hmm" in any script ("hmmm", "ம்ம்", "हम्म"): thinking out loud, never a yes. */
const BARE_HMM = /^(h+m+|hm+|ம்+|ம்ம்+|हम्म*्?|हम्म|हूँ+|उम्म*)[\s.!?…]*$/iu;

/** Only "hmm" (any script): a pause, not a decision to wait. */
export function isBareHmm(text: string): boolean {
  return BARE_HMM.test(L(text));
}

export function isHedge(text: string): boolean {
  return BARE_HMM.test(L(text)) || any(L(text), HEDGE);
}

/** A hedge that defers the decision ("baad mein bataunga", "let me think"), not just a "maybe" next to a choice. */
export function isStrongHedge(text: string): boolean {
  return isHedge(L(text).replace(/\b(maybe|shayad|perhaps|not sure|unsure)\b|शायद/giu, " "));
}

// ---------- complaint about the delivery ----------
// The customer blames the courier or the service ("your delivery guy never called", "I was home").
// The agent apologises first, without blaming anyone or promising anything, then offers the fixes.
const COMPLAINT: RegExp[] = [
  /\b(didn'?t|did not|never|no one|nobody|not even|without)\s+(even\s+)?(call|called|calling|come|came|coming|ring|rang|show|showed|knock|knocked|contact|contacted|try|tried|attempt\w*|reach\w*)\b/i,
  /\b(no|never got a|didn'?t get a|didn'?t receive a)\s+(call|phone call|missed call)\b|\bi was (at )?(home|there|available)\b|\bi was in\b(?!\s+(?:\w+\s+){0,2}(meeting|class|lecture|call|shower|bath|office|hospital|market|traffic|metro|train|flight|gym|exam|interview)\b)|(?<!\b(?:nobody|no one|noone|no-one)\s)\b(was|were) home\b|\b(rude|lied|lying|liar|fake (attempt|remark|reason|update)|false (attempt|remark|update))\b|\b(had|kept) (the )?(cash|money)( ready)?\b|\bnot my fault\b|\bshould have called\b|\btook it back\b|\bthird time\b|\bagain and again\b|\bevery time\b|\bso much trouble\b|\bvery (bad|poor) (service|experience)\b|\bterrible\b|\bfrustrat\w*|\bdisappoint\w*|\bupset\b|\bwhat (is this|nonsense)\b/i,
  // "Delivery boy ne 50 rupaye zyada maange", "your guy asked for extra money": a complaint about the courier.
  /\b(asked|demanded|wanted|charged|took)\s+(me\s+)?(for\s+)?(rs\.?\s*)?(\d+\s+)?(rupees\s+|rs\s+)?(extra|more)(\s+money)?\b|\bextra\s+(money|paise|charges?)\b|\b(zyada|jyada|extra)\s+(paise\s+|paisa\s+|rupaye\s+|rupees\s+)?(maange|maanga|mange|manga|liye|liya|maang\s+raha)\b|ज़्यादा\s*पैसे|ज्यादा\s*पैसे|அதிக\s*பணம்\s*கேட்/iu,
  /\b(phone|call|fone|cal)\s+(hi\s+|tak\s+|bhi\s+)?(nahi|nhi|nahin|na)\s+(aya|aaya|kiya|kia|kara|lagaya|uthaya)\b|\b(koi|banda|delivery\s*(wala|vala|boy|guy))\s+(aaya|aya)\s+(hi\s+)?(nahi|nhi)\b|\b(aaya|aya)\s+(hi\s+)?(nahi|nhi)\b|\bghar\s+(par|pe|mein|me)\s+(hi\s+)?(tha|thi|the)\b|\b(cash|paise|paisa)\s+(to\s+)?(tha|the|thi|ready tha)\b|\bbina\s+(call|phone|bataye)\b|\bjh(o)?o?th\w*|\bjhuth\w*|\bbad?tameez\w*|\b(ye|yeh)\s+kya\s+(baat|tarika|hai)\b|\bkya\s+baat\s+hui\b|\bpareshan\w*\b|\b(wapas|vapas)\s+le\s+(gaya|gya|gaye)\b|\bcall\s+kar\s+(leta|lete|leti|sakta tha)\b|\bsamajh\s+(nahi|nhi)\s+aaya\b|\bitni\s+(baar|dikkat)\b|\bbaar\s+baar\b|\bhad\s+hai\b|\b(teesri|tisri|doosri|dusri|chauthi)\s+baar\b/i,
  /(फ़ोन|फोन|कॉल)\s*(ही\s*|तक\s*|भी\s*)?नहीं\s*(आया|किया|उठाया)|(कोई|डिलीवरी\s*वाला)\s*(आया\s*)?(ही\s*)?नहीं\s*आया|आया\s*(ही\s*)?नहीं|घर\s*(पर|पे|में)\s*(ही\s*)?(था|थी|थे)|(कैश|पैसे|नकद)\s*(तो\s*)?(था|थे|थी)|झूठ|बदतमीज़?|क्या\s*बात\s*हुई|परेशान|बार\s*बार|हद\s*है|(तीसरी|दूसरी|चौथी)\s*बार/u,
  /\b(call|phone)\s+(pannala|pannale|varala|varale|panna\s*illa)\b|\b(yarum|yaarum)\s+(varala|varale)\b|\bveet(l|il)a\s*(than|dhaan|thaan)\b|கால்\s*(வரல|பண்ணல|வரவில்லை)|போன்\s*(வரல|பண்ணல|வரவில்லை)|யாரும்\s*(வரல|வரவில்லை)|வீட்டில்(தான்)?\s*இருந்தேன்|பொய்/iu,
];
export function isComplaint(text: string): boolean {
  // "I never refused it": the courier's note was wrong, which is a complaint about the attempt.
  return any(L(text), COMPLAINT) || neverRefused(text) || insultsService(text);
}

// ---------- questions about the order itself ----------
const ORDER_QUESTION: RegExp[] = [
  // "Which one? I ordered like 3 things", "kaunsa wala? 2-3 cheezein mangayi hain": several parcels in transit.
  /\b(which|what)\s+one\b.*\b(order(ed|s)?|parcels?|things|items|packages?)\b|\b(i\s+(have\s+)?ordered|i\s+have)\s+(like\s+)?(\d|two|three|four|many|multiple|several|a\s+lot\s+of)\b.*\b(things|items|orders|parcels|packages|stuff)\b|\b(many|multiple|several)\s+(orders|parcels|packages)\b/i,
  /\b(kaunsa|konsa|kaun\s*sa|kon\s*sa)\s+wala\b|\b(\d|do|teen|char|kai)(\s*-\s*\d)?\s+(cheez\w*|saman|samaan|order|parcel)\w*\s+(mangay\w*|mangwa\w*|order\s+ki\w*)/i,
  /कौन\s*सा\s*वाला|(तीन|दो|चार|कई|\d)\s*(चीज़ें|चीजें|सामान|ऑर्डर|पार्सल)\s*(मंगा|ऑर्डर)/u,
  /\b(what|which)\s+(did i order|product|item|order|parcel|package|thing|brand)\b|\bwhat (is|was) (it|in it|inside|the (order|parcel|product))\b|\bhow much\b(?!\s+time)|\b(order|awb|tracking)\s*(id|number|no)\b|\bwhat('s| is) the (amount|price|total)\b|\bi forgot (what|which)\b/i,
  /\b(kaun\s*sa|kaunsa|konsa|kon sa)\s+(order|saman|samaan|product|item|parcel)\b|\bkya\s+(order|mangaya|mangwaya|manga)\s*(tha|thi|hai)?\b|\b(order|parcel)\s+(kya|kaunsa)\s+(tha|hai)\b|\bkitn(e|a|i)\s+(ka|ki|ke|paise|rupaye|rupees|amount)\b|\bamount\s+kitna\b|\bkitna\s+(dena|pay|amount)\b/i,
  /कौन\s*सा\s*(ऑर्डर|आर्डर|सामान|पार्सल)|क्या\s*(ऑर्डर|आर्डर|मंगाया)|कितने\s*(का|की|के|पैसे|रुपये)|कितना\s*(देना|पैसा)/u,
  /என்ன\s*(ஆர்டர்|பார்சல்|பொருள்)|எவ்வளவு|எந்த\s*(ஆர்டர்|பார்சல்)|\b(enna|endha|entha)\s+(order|parcel)\b|\bevvalavu\b|\bevlo\b/iu,
];
// ---------- why are you contacting me ----------
// "Why are you calling?", "why do you need to come?", "what's this about?", "who is this?":
// answered with who we are, why we got in touch and what we can do, from the shipment.
const WHY_CONTACT: RegExp[] = [
  // "why you are not delivering it and calling me", "why aren't you just delivering it?", "why do I need to tell you a day?"
  /\bwhy\s+(?:are\s+)?(?:you|u)\s+(?:are\s+)?(?:not\s+(?:just\s+)?deliver\w*|calling)\b|\bwhy\s+(?:aren'?t|are\s+not|don'?t|do\s+not|didn'?t|did\s+not|can'?t|cannot)\s+(?:you|u|they)\s+(?:just\s+)?(?:deliver|bring|send|drop)\w*|\bwhy\s+(?:do|should|would|must)\s+i\s+(?:need\s+to\s+|have\s+to\s+)?(?:tell|give|choose|pick|decide|say)\b/i,
  /\bwhy\s+(are|r|did|do|would)\s+(you|u)\s+(calling|call|messag\w*|text\w*|contact\w*|need\s+to\s+come|want\s+to\s+come|com(e|ing))\b|\bwhy\s+(do|would)\s+(you|u|they)\s+need\s+to\s+come\b|\bwhat('?s| is| was)\s+(this|it|the\s+call)\s+(about|regarding|for)\b|\bwhat('?s| is)\s+the\s+(scene|matter|issue|problem)\b|\bwho\s+(is\s+this|are\s+you|is\s+calling)\b|\bwhere\s+do\s+(you|u)\s+need\s+to\s+come\b/i,
  /\b(kyu|kyun|kyon|kiu)\s+(call|phone|message|msg)\s+(kiya|kiye|kar\s+rahe)\b|\b(call|phone)\s+(kyu|kyun|kyon)\s+(kiya|kiye)\b|\bkis\s+(liye|baare\s+mein|baat\s+ke\s+liye)\s+(call|phone|message)\b|\bkaun\s+(bol|baat\s+kar)\s+(raha|rahe|rahi)\b|\b(aana|aane)\s+(kyu|kyun)\b|\bkya\s+(scene|mamla|baat)\s+hai\b/i,
  /क्यों\s*(कॉल|फ़ोन|फोन|मैसेज)|(कॉल|फ़ोन|फोन)\s*क्यों|किस\s*(बारे\s*में|लिए)\s*(कॉल|फ़ोन|फोन)|कौन\s*बोल\s*रहे|क्या\s*(मामला|बात)\s*है/u,
  /ஏன்\s*(அழைத்த|கால்|போன்)|யார்\s*பேசு|எதற்காக\s*(அழை|கால்)|\b(en|yen)\s+call\s+pann|\byaaru\s+pesu|\bedhukku\s+call\b/iu,
];

export function isWhyContact(text: string): boolean {
  return any(L(text), WHY_CONTACT);
}

// ---------- as soon as possible ----------
// "ASAP", "earliest", "jaldi se jaldi", "सबसे जल्दी", "how soon can you come?", "kab tak aa sakte
// ho?": the customer lets us pick the earliest bookable slot. The agent reads that slot back and
// waits for a yes, as with any other choice.
const ASAP: RegExp[] = [
  /\b(as\s+soon\s+as\s+(possible|you\s+can)|asap|a\.s\.a\.p|as\s+(early|fast|quick(ly)?)\s+as\s+(possible|you\s+can)|earliest|soonest|fastest\s+(possible|delivery|slot|day)|first\s+(available|possible)|next\s+available|right\s+away|today\s+itself|immediately|urgent(ly)?|quickly\s+as\s+possible)\b/i,
  /\b(nearest|closest)\s+(possible\s+)?(day|date|slot|time|din|available)\b/i,
  // "Send it right now", "Right now?": urgency about the delivery ("I don't have cash right now" is not).
  /\b(send|deliver|bring|come|ship|dispatch)\w*\b[^.?!]*\bright\s+now\b|(?:^|[.?!]\s*)right\s+now\s*[?!]/i,
  /\bwhatever('?s|\s+is)?\s+(fastest|quickest|earliest|soonest)\b|\bwhenever('?s|\s+is)?\s+(fastest|quickest|earliest|soonest)\b|\b(fastest|quickest)\s+(one|option|way|you\s+can)\b/i,
  /\bhow\s+(soon|fast|quickly|early)\b|\bwhen\s+can\s+(you|u|it|they)\s+(come|deliver|bring|send|reach)\b|\bwhat('?s| is)\s+the\s+earliest\b/i,
  /\b(today|aaj|tonight)\b.*\bif\s+possible\b|\bif\s+possible\b.*\b(today|aaj)\b|\baaj\s+(hi\s+)?ho\s+sake\b/i,
  /\bjald(i)?\s+se\s+jald(i)?\b|\b(jitna|jitni|jitne|kitna|kitni|kitne|sabse)\s+jaldi\b|\bjaldi\s+(bhej|bhijwa|la|le\s+aa|deliver|aa|aao|aana|karo|kar\s+do|chahiye)\w*|\bturant\b|\bfauran\b|\babhi\s+ke\s+abhi\b|\b(latest|jaldi)\s+kab\s+tak\b|\bkab\s+tak\s+(aa|la|bhej|deliver|pahuncha)\w*|\bkab\s+(aa|la)\s+(sakte|sakta|sakti|paoge|paenge)\b|\bkab\s+(aaoge|aayenge|aaenge|aaogi)\b|\bnearest\s+(din|day)\b/i,
  /जल्द\s*से\s*जल्द|(जितना|जितनी|जितने|कितना|कितनी|कितने|सबसे)\s*जल्दी|जल्दी\s*(भेज|भिजवा|ला|ले\s*आ|डिलीवर|आ|कर)|तुरंत|फ़ौरन|फौरन|कब\s*तक\s*(आ|ला|भेज|पहुँच|पहुंच)|कब\s*(आ|ला)\s*सकते|कब\s*(आओगे|आएंगे|आएँगे|आयेंगे)|nearest\s*दिन/u,
  /சீக்கிரம்|சீக்கிரமா|சீக்கிரமாக|விரைவில்|விரைவாக|எவ்வளவு\s*சீக்கிரம்|எப்போது\s*வர\s*முடியும்|எப்ப\s*வர\s*முடியும்|\b(seekiram|seekram|sikiram|seekirama|sikirama)\b|\beppo\s+vara\s+mudiyum\b/iu,
];
const NOT_ASAP = /\b(no|not|koi|bina)\s+(hurry|rush|urgency|jaldi|urgent)\b|\bjaldi\s+(nahi|nhi|nahin)\b|\bnot\s+urgent\b|\bas\s+soon\s+as\s+i\b|जल्दी\s*नहीं|कोई\s*जल्दी\s*नहीं|அவசரம்\s*இல்லை/iu;

// "Whenever", "any day is fine", "jab bhi aao", "kabhi bhi aa jao", "எப்போ வேணாலும் வாங்க": no day in
// mind, so the earliest slot is the natural proposal (read back like any other choice). The caller
// only uses it when no day or time came with it and no day is chosen yet.
const ANY_DAY: RegExp[] = [
  /\bwhenever\b(?!\s+(?:i|we)\b)|\bany\s*(?:day|date|time)\b|\banytime\b|\bwhatever\s+(?:day|date|time)\b|\b(?:day|date|time)\s+doesn'?t\s+matter\b|\bdoesn'?t\s+matter\s+(?:when|which\s+day)\b/i,
  /\bjab\s+bhi\b|\bkabhi\s+bhi\b|\b(?:koi|kisi)\s+bhi\s+(?:din|time|samay|waqt)\b/i,
  /जब\s*भी|कभी\s*भी|(?:कोई|किसी)\s*भी\s*(?:दिन|समय|वक़्त|वक्त)/u,
  /எப்போ\s*வேணாலும்|எப்ப\s*வேணாலும்|எப்போது\s*வேண்டுமானாலும்|எந்த\s*நாள(?:ும்|ானாலும்|\s*வேணாலும்)|\beppo\s+(?:venaalum|venalum|vennalum)\b/iu,
];
export function saysAnyDay(text: string): boolean {
  return any(L(text), ANY_DAY);
}

export function isAsap(text: string): boolean {
  const t = L(text);
  return any(t, ASAP) && !NOT_ASAP.test(t);
}

// "Just deliver it", "just send it": don't ask me, bring it. The engine reads it as ASAP unless the
// message is also a yes (then it answers a read-back: "yes, just deliver it").
const JUST_DELIVER = /\bjust\s+(?:deliver|send|bring|drop)\s+(?:it|the\s+(?:parcel|order|package))\b(?!\s+(?:on|at|by|tomorrow|today|in\s+the|next|this|day\s+after|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday))/i;

export function justDeliver(text: string): boolean {
  return JUST_DELIVER.test(L(text));
}

// ---------- an excuse for missing the courier ----------
// "I was in a meeting, couldn't pick up", "phone was off", "main bahar tha": the customer explains,
// they don't blame anyone. Not a complaint (no apology for our fault) and not a no: a short
// understanding line, then the next question.
const EXCUSE: RegExp[] = [
  /\bi\s+was\s+(in\s+(a|the|my|an)?\s*(meeting|class|lecture|call|shower|bath|office|hospital|market|traffic|metro|train|flight|gym|exam|interview)|at\s+(work|office|the\s+office|college|school|the\s+hospital|the\s+gym)|busy|out|outside|away|travel+ing|driving|sleeping|asleep|not\s+(at\s+)?home|not\s+well|sick|unwell)\b/i,
  /\b(couldn'?t|could\s+not|wasn'?t\s+able\s+to|didn'?t|did\s+not)\s+(pick\s+(it\s+)?up|take\s+the\s+call|answer|attend|hear\s+(the|my)\s+(phone|call))\b|\bmissed\s+(the|your|his|their)\s+(call|calls)\b/i,
  // "nobody was home", "I was at my sister's place / out of town": where they were, nobody to blame.
  /\b(nobody|no one|noone)\s+(was|were)\s+(at\s+)?home\b|\bi\s+was\s+(at\s+(my|a)\s+\w+'?s?\s+(place|house|home)|out\s+of\s+(town|station|the\s+city))\b/i,
  /\b(my\s+)?(phone|mobile|cell)\s+(was|got)\s+(off|switched\s+off|dead|on\s+silent|silent|not\s+working|out\s+of\s+(charge|battery))\b|\bbattery\s+(died|was\s+dead|dead)\b|\bno\s+network\b|\bnetwork\s+(issue|problem)\b|\bi\s+(wasn'?t|was\s+not)\s+(available|reachable|free|around)\b/i,
  /\b(meeting|class|office|bahar|busy|bizi|travel)\s+(mein|me|mai|pe|par)?\s*(tha|thi|the)\b|\b(utha|uthaa|utha\s+hi)\s+(nahi|nhi|nahin)\s+(paya|payi|paaya|paayi|sake|saka|saki)\b|\b(phone|call)\s+(nahi|nhi)\s+(utha|uthaa)\s+(paya|payi|saka|saki)\b|\b(phone|mobile)\s+(band|off|switch\s*off|silent)\s+(tha|thi|ho\s+gaya)\b|\bso\s+(raha|rahi)\s+(tha|thi)\b|\bnetwork\s+(nahi|nhi)\s+(tha|aa\s+raha)\b|\bbattery\s+(khatam|dead)\b|\bavailable\s+(nahi|nhi|nahin)\s+(tha|thi|the)\b/i,
  /(मीटिंग|meeting|क्लास|ऑफिस|बाहर|busy|बिज़ी)\s*(में|मे|पर)?\s*(था|थी|थे)|उठा\s*नहीं\s*(पाया|पाई|पाए|सका|सकी)|(फ़ोन|फोन|phone)\s*(बंद|ऑफ|साइलेंट)\s*(था|थी|हो\s*गया)|सो\s*(रहा|रही)\s*(था|थी)|नेटवर्क\s*नहीं|(available|उपलब्ध)\s*नहीं\s*(था|थी|थे)/u,
  /மீட்டிங்\S*\s*இருந்த|வெளியே\s*இருந்த|வெளியில\s*இருந்த|பிஸி\S*\s*இருந்த|தூங்கி\S*|போன்\s*எடுக்க\s*(முடியல|முடியவில்லை)|போன்\s*(ஆஃப்|சுவிட்ச்\s*ஆஃப்)|\b(meeting|busy|veliya|veliye)\s*(la|ah|a)?\s*irundh?(en|aen|ein)\b|\bphone\s+edukka\s+mudiyala\b/iu,
];

export function isExcuse(text: string): boolean {
  return any(L(text), EXCUSE);
}

// ---------- hub pickup ----------
// "Can I pick it up from your hub?", "main khud aake le lunga", "godown se le lenge": not offered.
const HUB_PICKUP: RegExp[] = [
  /\b(pick\s*(it\s+|the\s+parcel\s+|my\s+(order|parcel)\s+)?up|collect\s+(it|the\s+parcel|my\s+(order|parcel))?|self[\s-]?pick\s*up|come\s+and\s+(take|get|collect))\b.*\b(hub|warehouse|office|branch|cent(re|er)|depot|godown|counter|facility)\b/i,
  /\b(hub|warehouse|depot|godown)\b.*\b(pick|collect|come|aake|aa\s*kar|le\s*(lu|lo|lenge|lunga|lungi|loonga))/i,
  /\b(khud|main|mai|hum)\s+(hi\s+)?(aake|aa\s*ke|aa\s*kar|jaake|jaa\s*kar)\s+le\s*(lunga|lungi|loonga|lenge|jaunga|jaungi)\b|\bself\s+pickup\b/i,
  /खुद\s*(ही\s*)?(आकर|जाकर)\s*ले\s*(लूंगा|लूँगा|लूंगी|लेंगे)|(हब|गोदाम|ऑफिस)\s*(से|पर)\s*(ले|पिकअप)/u,
  /நானே\s*வந்து\s*(வாங்கி|எடுத்து)|ஹப்|\bnaane\s+vanthu\s+(vaangi|eduth)|\bhub(-|\s)?(la|il)\b/iu,
];

export function isHubPickup(text: string): boolean {
  return any(L(text), HUB_PICKUP);
}

export function isOrderQuestion(text: string): boolean {
  return any(L(text), ORDER_QUESTION);
}

// ---------- change ----------
export function isChangeRequest(text: string): boolean {
  return any(L(text), [/\b(change|instead|rather|modify|update|badal|badlo|badal do)\b/i, /बदल|बदलो|बदलना/u, /மாற்ற|மாற்று/u]);
}

// ---------- prepaid ----------
const PREPAID: RegExp[] = [
  /\b(pay|paying|payment|pay karna|pay kar)\b.*\b(online|upi|card|link|net ?banking|gpay|phonepe|paytm)\b/i,
  /\b(online|upi|card|link|net ?banking|gpay|google pay|phonepe|phone pe|paytm)\b.*\b(pay|payment|bhugtan)\b/i,
  /\bonline\s+(kar|kardo|kar do|kar du|kar dunga|kar dungi|kar denge|de dunga|de denge|bhar\w*|pay\w*)\b/i,
  w("upi|gpay|google pay|phonepe|phone pe|paytm|net banking|netbanking|prepaid|pre-paid|payment link|pay link|pay online|online pay|online payment"),
  /\blink\s+(bhej|send|share|de)\w*|\b(send|share|bhej)\w*\s+(me\s+)?(the\s+|a\s+)?(payment\s+|pay\s+|upi\s+)?link\b/i,
  /ऑनलाइन|यूपीआई|पेमेंट\s*लिंक|लिंक\s*भेज|प्रीपेड/u,
  // Tamil stems without the final virama, so case endings match too (ஆன்லைனில், லிங்கை).
  /ஆன்லைன|யுபிஐ|லிங்க|ப்ரீபெய்ட|ஜிபே/u,
];
const PREPAID_NEG: RegExp[] = [
  /\b(no|not|don'?t|dont|can'?t|cannot)\s+(\w+\s+)?(online|upi|card|link|gpay|paytm)\b|\b(online|upi|link)\s+(nahi|nahin|nhi|not)\b/i,
  /(ऑनलाइन|यूपीआई|लिंक)\s*(नहीं|नही)|(नहीं|नही)\s*(ऑनलाइन)/u,
  /(ஆன்லைன|யுபிஐ|லிங்க)\S*\s*(இல்லை|வேண்டாம்|முடியாது)/u,
];
export function wantsPrepaid(text: string): boolean {
  const t = L(text);
  return any(t, PREPAID) && !any(t, PREPAID_NEG);
}

// ---------- refusal ----------
const NEVER_ORDERED: RegExp[] = [
  /\b(never|didn'?t|did not|have not|haven'?t|not)\s+(ordered|order(ed)? (this|it|anything))\b/i,
  /\bnot my (order|parcel|package|item|product)\b|\bnot mine\b|\bwrong (order|parcel|item|product)\b|\bnot ordered\b|\bnever placed\b/i,
  /\border\s+(hi\s+)?(nahi|nhi|nahin)\s+(kiya|kia|kara)\b|\b(nahi|nhi)\s+(manga|mangaya|mangwaya|mangvaya)\b|\bgalat\s+(order|parcel|saman|samaan)\b|\bmaine\s+(koi\s+|yeh\s+|ye\s+)?order\s+(hi\s+)?(nahi|nhi)\b|\bmera\s+order\s+(nahi|nhi)\b/i,
  /ऑर्डर\s*(ही\s*)?नहीं\s*किया|आर्डर\s*(ही\s*)?नहीं\s*किया|मेरा\s*(ऑर्डर|आर्डर)\s*नहीं/u,
  /ஆர்டர்\s*செய்யவில்லை|ஆர்டர்\s*பண்ணல|ஆர்டர்\s*பண்ணவில்லை|நான்\s*ஆர்டர்\s*செய்ய/u,
];
const RETURN_CANCEL: RegExp[] = [
  /\bcancel\w*\b|\brto\b/i,
  /\breturn\s+(it|this|that|the|back|order|parcel)\b|\breturn it\b|\bsend\s+(it\s+|this\s+)?back\b|\btake\s+(it\s+|this\s+)?back\b/i,
  /\b(wapas|vapas|waapas)\s+(le|bhej|kar|lo|karo|jao|bhejo|le jao|le jaiye)\w*/i,
  /वापस\s*(ले|भेज|कर|लौटा)|रद्द|कैंसल|लौटा\s*दो|लौटा\s*दीजिए/u,
  /ரத்து|திருப்பி\s*(அனுப்பு|எடுத்து|கொண்டு)|கேன்சல்/u,
];
const NO_LONGER: RegExp[] = [
  /\b(don'?t|do not|dont|no longer|not)\s+(want|need|interested)\b|\bnot interested\b|\bno need\b/i,
  /\b(nahi|nhi|nahin|nai)\s+(chahiye|chaiye|chahie|lena|leni|lunga|lungi)\b|\b(chahiye|lena)\s+(nahi|nhi)\b|\bab nahi\b|\bzarurat nahi\b|\bzaroorat nahi\b/i,
  /(नहीं|नही)\s*चाहिए|नहीं\s*लेना|नहीं\s*लूँगा|नहीं\s*लूंगा|ज़रूरत\s*नहीं|जरूरत\s*नहीं/u,
  /வேண்டாம்|தேவையில்லை|தேவை\s*இல்லை|வாங்க\s*மாட்டேன்/u,
];
export type Refusal = { kind: "never_ordered" | "return" | "no_longer"; strong: boolean } | null;
export function refusal(text: string): Refusal {
  // "paise wapas karo" asks for money back (a refund), not for the parcel to go back.
  const t = L(text).replace(/\b(wapas|vapas|waapas)\s+le\s+(gaya|gya|gaye|gayi|gaya tha|aaya)\b|\b(took|taken) it back\b|வாபஸ்\s*கொண்டு\s*போய்ட்டா\S*/giu, " ").replace(/\b(paise|paisa|money)\s+(wapas|vapas|waapas|back)\b|पैसे\s*वापस|पैसा\s*वापस|பணம்\s*திரும்ப\S*|பணத்தை\s*திரும்ப\S*/giu, " ");
  if (any(t, NEVER_ORDERED)) return { kind: "never_ordered", strong: true };
  if (any(t, RETURN_CANCEL)) return { kind: "return", strong: true };
  if (any(t, NO_LONGER)) return { kind: "no_longer", strong: false };
  return null;
}

// ---------- accept delivery ----------
const ACCEPT: RegExp[] = [
  /\b(i )?(want|need) (it|this|the (order|parcel|product|item))\b|\b(deliver|send|bring) (it|this|the order|the parcel)\b|\bi('ll| will) take\b|\bstill want\b|\byes,? i want\b|\bplease deliver\b/i,
  /\b(chahiye|chaiye|le lunga|le lungi|le lenge|lelunga|bhej do|bhejdo|le aao|le aana|aa jao|aa jana|deliver kar do|deliver kar de|deliver karo|deliver kardo)\b/i,
  /\bdeliver\s*(कर|करो|कर\s*दो|कर\s*दे|कर\s*दीजिए)(?![\p{L}\p{M}])/iu,
  /चाहिए|ले\s*लूँगा|ले\s*लूंगा|ले\s*लूँगी|भेज\s*दीजिए|भेज\s*दो|आ\s*जाइए|आ\s*जाओ|ले\s*आइए|डिलीवर\s*कर/u,
  /வேண்டும்|வாருங்கள்|அனுப்புங்கள்|கொண்டு\s*வாருங்கள்|வாங்குகிறேன்|டெலிவரி\s*செய்யுங்கள்/u,
];
// "I never refused it", "maine mana nahi kiya": the courier's "refused" remark is wrong, they want it.
const NEVER_REFUSED: RegExp[] = [
  /\b(?:i\s+)?(?:never|didn'?t|did\s+not|have\s+not|haven'?t)\s+(?:even\s+)?(?:refuse|refused|decline|declined|say\s+no|said\s+no|reject|rejected)\b/i,
  /\b(?:maine|mai|main|humne)\s+(?:to\s+)?(?:koi\s+)?mana\s+(?:nahi|nhi|nahin)\s+(?:kiya|kia|kara)\b|\bmana\s+(?:nahi|nhi|nahin)\s+(?:kiya|kia)\b/i,
  /(?:मैंने|हमने)\s*(?:तो\s*)?(?:कोई\s*)?मना\s*नहीं\s*किया|मना\s*नहीं\s*किया/u,
  /மறுக்கவில்லை|மறுக்கல|நான்\s*மறுக்க\S*\s*இல்லை/u,
];

export function neverRefused(text: string): boolean {
  return any(L(text), NEVER_REFUSED);
}

export function acceptsDelivery(text: string): boolean {
  return any(L(text), ACCEPT) || neverRefused(text);
}

// ---------- off-topic ----------
const OFF_TOPIC: RegExp[] = [
  w("cricket|match|score|ipl|weather|rain|raining|movie|movies|film|song|songs|news|politics|election|joke|recipe|stock|stocks|shares|bitcoin|crypto|horoscope|football|tennis|exam|homework|barish|baarish"),
  /\b(recommend|suggest|best|good|accha|acha|achha|badhiya)\s+(a\s+)?(phone|mobile|laptop|tv|movie|restaurant|book|song|shoes)\b/i,
  /\b(recommend|suggest)\b/i,
  /\b(who|kaun|kisne)\s+(won|jeeta|jeeti|jita)\b|\bjeeta\b|\bmausam\b|\bphone batao\b|\bkya chal raha\b/i,
  /मैच|क्रिकेट|मौसम|बारिश|फ़िल्म|फिल्म|गाना|कौन\s*जीता|जीता|चुनाव|मज़ाक|चुटकुला/u,
  /மேட்ச்|கிரிக்கெட்|ஜெயித்தார்|ஜெயித்தது|வானிலை|மழை|சினிமா|படம்|பாட்டு|தேர்தல்|ஜோக்/u,
];
export function isOffTopic(text: string): boolean {
  return any(L(text), OFF_TOPIC);
}

/** A question with nothing we recognise ("what's your name?") reads as off-topic rather than unclear. */
export function looksLikeQuestion(text: string): boolean {
  return /\?\s*$/.test(text.trim()) || /^(what|who|why|how|which|kya|kaun|kyun|kaise|क्या|कौन|क्यों|कैसे|என்ன|யார்|ஏன்|எப்படி)\b/iu.test(L(text));
}

/** Words that tie a message to the delivery ("come", "bhej", "டெலிவரி"); a bare "today?" without them is small talk. */
export function mentionsDelivery(text: string): boolean {
  return any(L(text), [
    /\b(come|coming|deliver\w*|bring|send|drop|courier|parcel|package|order|slot|time|available|home|reattempt|attempt|aa|aao|aana|aaiye|aayenge|bhej\w*|lao|le aao|delivery)\b/i,
    /आइए|आना|आओ|आएँ|आएंगे|आ\s*जा|भेज|डिलीवरी|पार्सल|ऑर्डर|लाइए|लाओ/u,
    /வாருங்க|வாங்க|வருவீர|வரலாம்|வரவும்|கொண்டு|அனுப்ப|டெலிவரி|பார்சல்|ஆர்டர்/u,
  ]);
}
