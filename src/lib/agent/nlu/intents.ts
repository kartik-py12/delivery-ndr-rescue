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
];
export function isOptOut(text: string): boolean {
  return OPT_OUT_WHOLE.test(bare(text)) || any(L(text), OPT_OUT);
}

// ---------- abuse ----------
const ABUSE: RegExp[] = [
  w("idiot|idiots|stupid|useless|worst|nonsense|rubbish|bloody|damn|fool|fools|moron|morons|pathetic|crap|bastard|bastards|fuck|fucking|f\\*+k|wtf|bullshit|dumb|shameless|disgusting|hopeless"),
  /\bgo to hell\b|\bshut up\b|\bwasting my time\b|\bwaste of time\b|\bget lost\b/i,
  w("pagal|bekaar|bekar|bakwas|bakwaas|chutiya|chutiye|kamina|kamine|ullu|gadha|gadhe|nalayak|saala|saale|harami|kutte|bevkoof|bewkoof|bewakoofi|ghatiya|faltu|nikamme|nikamma"),
  /dimaa?g\s+(mat\s+)?(kharab|khao|kha\s+rahe)|pareshan\s+mat\s+karo|tang\s+mat\s+karo|bhaad\s+mein\s+jao/i,
  /बेकार|पागल|बकवास|बेवकूफ़?|मूर्ख|गधे|नालायक|कमीने|घटिया|फालतू|निकम्मे|परेशान\s*मत\s*करो|दिमाग\s*मत\s*खाओ|तंग\s*मत\s*करो|भाड़\s*में\s*जाओ/u,
  /பயனற்ற|முட்டாள்|மோசமான|லூசு|கேவலம்|தொல்லை\s*செய்யாதீர்கள்|தொல்லை\s*பண்ணாதீங்க|நாசமா|அறிவில்லை|மடையன்/u,
];
export function isAbuse(text: string, brand?: string): boolean {
  let t = L(text);
  // "Bewakoof" is also a brand name: don't read the brand as an insult.
  if (brand) t = t.split(brand.toLowerCase()).join(" ");
  return any(t, ABUSE) || (/\bbewakoof\b/i.test(t) && !(brand ?? "").toLowerCase().includes("bewakoof"));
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
  /\b(call me|give me a call|call back|callback|call kar(o|do|iye)?|phone kar(o|do)?)\b/i,
  /\b(insaan|insan|agent|executive|kisi|banda|aadmi)\s+se\s+baat\b/i,
  /(इंसान|एजेंट|किसी|आदमी|व्यक्ति)\s*से\s*बात|कॉल\s*(करो|कीजिए|करें)|फ़ोन\s*(करो|कीजिए)/u,
  /மனிதரிடம்|ஏஜென்ட்|யாரிடமாவது\s*பேச|கால்\s*(பண்ணுங்க|செய்யுங்கள்)|அழையுங்கள்/u,
];
export function isAskHuman(text: string): boolean {
  return any(L(text), ASK_HUMAN);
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
  w("haan|han|haa|ha|hn|hnn|hanji|haanji|haan ji|ha ji|ji haan|jee|ji|theek|thik|thikk|sahi|bilkul|kar do|kardo|chalega|chalo|hmm+|hm|bhej do|book karo|book kar do"),
  /हाँ|हां|(?<![\p{L}\p{M}])हा(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])जी(?![\p{L}\p{M}])|सही|ठीक|बिल्कुल|बिलकुल|कर दो|कर दीजिए|चलेगा/u,
  /ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|ஓக்கே|உறுதி|செய்யுங்கள்|சரியானது/u,
  /👍|✅|👌/u,
];
const NO: RegExp[] = [
  w("no|nope|nah|nahi|nahin|nhi|nai|na|not|wrong|incorrect|galat|mat"),
  /\b(don'?t|do not|dont|isn'?t|is not|not correct|not right)\b/i,
  /नहीं|नही|(?<![\p{L}\p{M}])ना(?![\p{L}\p{M}])|गलत|ग़लत|(?<![\p{L}\p{M}])मत(?![\p{L}\p{M}])/u,
  /இல்லை|தவறு|வேண்டாம்|இல்ல(?![\p{L}\p{M}])/u,
  /👎|❌/u,
];
export function yesNo(text: string): { yes: boolean; no: boolean } {
  const t = L(text).replace(YES_PHRASES, " okay ");
  const yes = any(t, YES);
  const no = any(t, NO);
  // "sahi nahi hai", "not correct": a negated yes is a no.
  if (yes && no) return { yes: false, no: true };
  return { yes, no };
}

// ---------- change ----------
export function isChangeRequest(text: string): boolean {
  return any(L(text), [/\b(change|instead|rather|modify|update|badal|badlo|badal do)\b/i, /बदल|बदलो|बदलना/u, /மாற்ற|மாற்று/u]);
}

// ---------- prepaid ----------
const PREPAID: RegExp[] = [
  /\b(pay|paying|payment|pay karna|pay kar)\b.*\b(online|upi|card|link|net ?banking|gpay|phonepe|paytm)\b/i,
  /\b(online|upi|card|link|net ?banking|gpay|google pay|phonepe|phone pe|paytm)\b.*\b(pay|payment|bhugtan)\b/i,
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
  const t = L(text).replace(/\b(paise|paisa|money)\s+(wapas|vapas|waapas|back)\b|पैसे\s*वापस|पैसा\s*वापस|பணம்\s*திரும்ப\S*|பணத்தை\s*திரும்ப\S*/giu, " ");
  if (any(t, NEVER_ORDERED)) return { kind: "never_ordered", strong: true };
  if (any(t, RETURN_CANCEL)) return { kind: "return", strong: true };
  if (any(t, NO_LONGER)) return { kind: "no_longer", strong: false };
  return null;
}

// ---------- accept delivery ----------
const ACCEPT: RegExp[] = [
  /\b(i )?(want|need) (it|this|the (order|parcel|product|item))\b|\b(deliver|send|bring) (it|this|the order|the parcel)\b|\bi('ll| will) take\b|\bstill want\b|\byes,? i want\b|\bplease deliver\b/i,
  /\b(chahiye|chaiye|le lunga|le lungi|le lenge|lelunga|bhej do|bhejdo|le aao|le aana|aa jao|aa jana|deliver kar do|deliver karo)\b/i,
  /चाहिए|ले\s*लूँगा|ले\s*लूंगा|ले\s*लूँगी|भेज\s*दीजिए|भेज\s*दो|आ\s*जाइए|आ\s*जाओ|ले\s*आइए|डिलीवर\s*कर/u,
  /வேண்டும்|வாருங்கள்|அனுப்புங்கள்|கொண்டு\s*வாருங்கள்|வாங்குகிறேன்|டெலிவரி\s*செய்யுங்கள்/u,
];
export function acceptsDelivery(text: string): boolean {
  return any(L(text), ACCEPT);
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
