// Seeds ~40 realistic conversations under tms_keys.id = 'fixture' so the ops console can be built and demoed
// without the agent or the TMS. Idempotent: it deletes its own rows first.
//   DATABASE_URL=postgres://postgres@localhost:5433/ndr npx tsx scripts/seed-ui-fixtures.ts
import { Pool } from "pg";

type Lang = "en" | "hinglish" | "hi" | "ta";
type Scenario =
  | "reattempt"
  | "future"
  | "address"
  | "prepaid"
  | "rto"
  | "optout"
  | "refund_handoff"
  | "abuse_handoff"
  | "noreply"
  | "active"
  | "confirming"
  | "takeover"
  | "takeover_resolved";

const KEY = "fixture";

// One seeded PRNG so every run produces the same fixtures.
let seed = 20261224;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join("");

const T: Record<string, Record<Lang, string>> = {
  greet: {
    en: "Hi {name}, this is Dellivery about your {brand} order ({awb}). Our courier couldn't deliver it today. I'm an automated assistant and this chat is recorded. Can I help fix it?",
    hinglish: "Hi {name}, main Dellivery se hoon, aapke {brand} order ({awb}) ke baare mein. Aaj courier delivery nahi kar paaya. Main ek automated assistant hoon, yeh chat record hoti hai. Kya main help karoon?",
    hi: "नमस्ते {name}, मैं Dellivery से हूँ, आपके {brand} ऑर्डर ({awb}) के बारे में। आज कूरियर डिलीवरी नहीं कर पाया। मैं एक ऑटोमेटेड असिस्टेंट हूँ और यह चैट रिकॉर्ड होती है। क्या मैं मदद करूँ?",
    ta: "வணக்கம் {name}, நான் Dellivery-இல் இருந்து பேசுகிறேன், உங்கள் {brand} ஆர்டர் ({awb}) பற்றி. இன்று கூரியர் டெலிவரி செய்ய முடியவில்லை. நான் ஒரு தானியங்கி உதவியாளர், இந்த உரையாடல் பதிவு செய்யப்படுகிறது. உதவலாமா?",
  },
  ask_slot: {
    en: "When should we try again? Today, tomorrow or the day after — morning, afternoon or evening?",
    hinglish: "Hum dobara kab aayein? Aaj, kal ya parso — subah, dopahar ya shaam?",
    hi: "हम दोबारा कब आएँ? आज, कल या परसों — सुबह, दोपहर या शाम?",
    ta: "மீண்டும் எப்போது வரலாம்? இன்று, நாளை அல்லது நாளை மறுநாள் — காலை, மதியம் அல்லது மாலை?",
  },
  cust_slot: {
    en: "I was out. Tomorrow evening works",
    hinglish: "Main ghar pe nahi tha, kal shaam ko aa jao",
    hi: "मैं घर पर नहीं था, कल शाम को आ जाइए",
    ta: "நான் வீட்டில் இல்லை, நாளை மாலை வாருங்கள்",
  },
  cust_future: {
    en: "I'm travelling. Deliver day after tomorrow in the morning please",
    hinglish: "Main bahar hoon, parso subah bhej dena",
    hi: "मैं बाहर हूँ, परसों सुबह भेज दीजिए",
    ta: "நான் ஊரில் இல்லை, நாளை மறுநாள் காலை அனுப்புங்கள்",
  },
  confirm_slot: {
    en: "Just to confirm: re-delivery on {date}, {slot}. Shall I book it? Reply yes to confirm.",
    hinglish: "Confirm kar doon: {date}, {slot} dobara delivery. Book kar doon? 'Haan' likhiye.",
    hi: "पुष्टि करें: {date}, {slot} दोबारा डिलीवरी। बुक कर दूँ? 'हाँ' लिखिए।",
    ta: "உறுதி செய்கிறேன்: {date}, {slot} மீண்டும் டெலிவரி. பதிவு செய்யலாமா? 'ஆம்' என பதிலளிக்கவும்.",
  },
  yes: { en: "Yes, correct", hinglish: "Haan sahi hai", hi: "हाँ, सही है", ta: "ஆம், சரி" },
  booked: {
    en: "Done ✅ Your re-delivery is booked for {date}, {slot}. Please keep ₹{cod} ready. Thank you!",
    hinglish: "Ho gaya ✅ {date}, {slot} delivery book hai. ₹{cod} ready rakhiye. Shukriya!",
    hi: "हो गया ✅ {date}, {slot} डिलीवरी बुक है। कृपया ₹{cod} तैयार रखें। धन्यवाद!",
    ta: "முடிந்தது ✅ {date}, {slot} டெலிவரி பதிவு செய்யப்பட்டது. ₹{cod} தயாராக வைத்திருங்கள். நன்றி!",
  },
  ask_address: {
    en: "The courier couldn't find your address. Could you send the full address with house number, a landmark and the pincode?",
    hinglish: "Courier ko address nahi mila. Poora address bhejiye — house number, landmark aur pincode ke saath?",
    hi: "कूरियर को पता नहीं मिला। कृपया पूरा पता भेजें — मकान नंबर, लैंडमार्क और पिनकोड के साथ।",
    ta: "கூரியருக்கு உங்கள் முகவரி கிடைக்கவில்லை. வீட்டு எண், அடையாளம் மற்றும் பின்கோடுடன் முழு முகவரியை அனுப்ப முடியுமா?",
  },
  cust_address: {
    en: "It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode {badpin}",
    hinglish: "Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode {badpin}",
    hi: "फ्लैट 302, शांति अपार्टमेंट्स, सेक्टर 21, SBI ATM के पास, पिनकोड {badpin}",
    ta: "பிளாட் 302, சாந்தி அபார்ட்மென்ட்ஸ், செக்டர் 21, SBI ATM அருகில், பின்கோடு {badpin}",
  },
  bad_pin: {
    en: "That pincode has only 5 digits. Could you check and send the 6-digit pincode?",
    hinglish: "Yeh pincode sirf 5 digit ka hai. 6 digit wala pincode check karke bhejiye?",
    hi: "यह पिनकोड सिर्फ़ 5 अंकों का है। कृपया 6 अंकों का पिनकोड जाँचकर भेजें।",
    ta: "அந்த பின்கோடில் 5 இலக்கங்கள் மட்டுமே உள்ளன. 6 இலக்க பின்கோடை சரிபார்த்து அனுப்ப முடியுமா?",
  },
  cust_pin: { en: "Sorry, it's {pin}", hinglish: "Sorry, {pin} hai", hi: "माफ़ कीजिए, {pin} है", ta: "மன்னிக்கவும், {pin}" },
  confirm_address: {
    en: "Updated address: Flat 302, Shanti Apartments, Sector 21 (near SBI ATM), {city} {pin}. Is this correct?",
    hinglish: "Naya address: Flat 302, Shanti Apartments, Sector 21 (SBI ATM ke paas), {city} {pin}. Sahi hai?",
    hi: "नया पता: फ्लैट 302, शांति अपार्टमेंट्स, सेक्टर 21 (SBI ATM के पास), {city} {pin}। क्या यह सही है?",
    ta: "புதிய முகவரி: பிளாட் 302, சாந்தி அபார்ட்மென்ட்ஸ், செக்டர் 21 (SBI ATM அருகில்), {city} {pin}. இது சரியா?",
  },
  address_done: {
    en: "Thanks! Your address is updated and the courier will try again on the next run.",
    hinglish: "Shukriya! Address update ho gaya, courier agli baar phir aayega.",
    hi: "धन्यवाद! पता अपडेट हो गया है, कूरियर अगली बार फिर आएगा।",
    ta: "நன்றி! உங்கள் முகவரி புதுப்பிக்கப்பட்டது, கூரியர் அடுத்த முறை மீண்டும் வருவார்.",
  },
  ask_cod: {
    en: "The courier says cash wasn't ready. Would you like to pay online instead? We'll send a secure payment link — or we can come back another day.",
    hinglish: "Courier ke hisaab se cash ready nahi tha. Kya aap online pay karna chahenge? Hum secure payment link bhej denge — ya kisi aur din aa jaayenge.",
    hi: "कूरियर के अनुसार नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे? हम सुरक्षित पेमेंट लिंक भेज देंगे — या किसी और दिन आ जाएँगे।",
    ta: "பணம் தயாராக இல்லை என்று கூரியர் கூறுகிறார். ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? பாதுகாப்பான கட்டண இணைப்பை அனுப்புவோம் — அல்லது வேறு நாளில் வருவோம்.",
  },
  cust_prepaid: {
    en: "Online is fine, send the link",
    hinglish: "Online kar dunga, link bhej do",
    hi: "ऑनलाइन कर दूँगा, लिंक भेज दीजिए",
    ta: "ஆன்லைனில் செலுத்துகிறேன், இணைப்பை அனுப்புங்கள்",
  },
  confirm_prepaid: {
    en: "To confirm: switch this order to prepaid (₹{cod}) and send a payment link to your number. OK?",
    hinglish: "Confirm: yeh order prepaid (₹{cod}) kar dein aur aapke number par payment link bhej dein? Theek hai?",
    hi: "पुष्टि करें: यह ऑर्डर प्रीपेड (₹{cod}) कर दें और आपके नंबर पर पेमेंट लिंक भेज दें? ठीक है?",
    ta: "உறுதி செய்ய: இந்த ஆர்டரை ப்ரீபெய்டாக (₹{cod}) மாற்றி உங்கள் எண்ணுக்கு கட்டண இணைப்பை அனுப்பலாமா?",
  },
  prepaid_done: {
    en: "Done ✅ The payment link is on its way by SMS. Once paid, we'll deliver on the next run.",
    hinglish: "Ho gaya ✅ Payment link SMS par aa raha hai. Payment ke baad agli run mein delivery.",
    hi: "हो गया ✅ पेमेंट लिंक SMS से आ रहा है। भुगतान के बाद अगली बार डिलीवरी होगी।",
    ta: "முடிந்தது ✅ கட்டண இணைப்பு SMS மூலம் வருகிறது. செலுத்திய பின் அடுத்த முறை டெலிவரி செய்வோம்.",
  },
  ask_refused: {
    en: "The courier says the order was refused. Just checking — do you not want this {brand} order? If something went wrong, I can try to help.",
    hinglish: "Courier ke hisaab se order refuse hua. Bas confirm kar raha hoon — kya aapko yeh {brand} order nahi chahiye? Koi problem ho toh bataiye.",
    hi: "कूरियर के अनुसार ऑर्डर लौटा दिया गया। बस पूछ रहा हूँ — क्या आपको यह {brand} ऑर्डर नहीं चाहिए? कोई परेशानी हो तो बताइए।",
    ta: "ஆர்டர் மறுக்கப்பட்டதாக கூரியர் கூறுகிறார். உறுதி செய்கிறேன் — இந்த {brand} ஆர்டர் உங்களுக்கு வேண்டாமா? ஏதாவது பிரச்சனை என்றால் சொல்லுங்கள்.",
  },
  cust_refuse: {
    en: "I never ordered this. Cancel it.",
    hinglish: "Maine yeh order kiya hi nahi. Cancel karo.",
    hi: "मैंने यह ऑर्डर किया ही नहीं। कैंसिल कीजिए।",
    ta: "நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.",
  },
  confirm_rto: {
    en: "Understood. I'll send it back to {brand}; you won't be charged. Shall I go ahead?",
    hinglish: "Samajh gaya. Main ise {brand} ko wapas bhej deta hoon, aapse kuch charge nahi hoga. Kar doon?",
    hi: "समझ गया। मैं इसे {brand} को वापस भेज देता हूँ, आपसे कोई शुल्क नहीं लिया जाएगा। कर दूँ?",
    ta: "புரிந்தது. இதை {brand}-க்கு திருப்பி அனுப்புகிறேன், உங்களிடம் கட்டணம் வசூலிக்கப்படாது. தொடரலாமா?",
  },
  rto_done: {
    en: "Done. The order is being returned to {brand}. Thanks for letting us know.",
    hinglish: "Ho gaya. Order {brand} ko wapas ja raha hai. Batane ke liye shukriya.",
    hi: "हो गया। ऑर्डर {brand} को वापस जा रहा है। बताने के लिए धन्यवाद।",
    ta: "முடிந்தது. ஆர்டர் {brand}-க்கு திருப்பி அனுப்பப்படுகிறது. தெரிவித்ததற்கு நன்றி.",
  },
  stop: { en: "STOP", hinglish: "STOP", hi: "बंद करो", ta: "நிறுத்து" },
  optout_ack: {
    en: "You won't get any more messages about this order. Take care.",
    hinglish: "Ab aapko is order ke baare mein aur message nahi aayenge. Dhyan rakhiye.",
    hi: "अब आपको इस ऑर्डर के बारे में और संदेश नहीं आएँगे। ध्यान रखिए।",
    ta: "இந்த ஆர்டர் பற்றி இனி உங்களுக்கு செய்திகள் வராது. நன்றி.",
  },
  cust_refund: {
    en: "This is the second time! I want a refund and a discount for the delay",
    hinglish: "Doosri baar ho raha hai! Mujhe refund aur discount chahiye",
    hi: "दूसरी बार हो रहा है! मुझे रिफंड और डिस्काउंट चाहिए",
    ta: "இது இரண்டாவது முறை! எனக்கு ரீஃபண்ட் மற்றும் தள்ளுபடி வேண்டும்",
  },
  handoff_refund: {
    en: "I'm sorry about the trouble. I can't offer refunds or discounts here, so I'm passing this to our delivery desk — someone will reply in this chat shortly.",
    hinglish: "Takleef ke liye maafi. Main yahan refund ya discount nahi de sakta, isliye delivery desk ko bhej raha hoon — jaldi koi isi chat mein reply karega.",
    hi: "असुविधा के लिए क्षमा करें। मैं यहाँ रिफंड या डिस्काउंट नहीं दे सकता, इसलिए डिलीवरी डेस्क को भेज रहा हूँ — जल्द ही कोई इसी चैट में जवाब देगा।",
    ta: "சிரமத்திற்கு மன்னிக்கவும். இங்கே ரீஃபண்ட் அல்லது தள்ளுபடி வழங்க முடியாது, எனவே டெலிவரி குழுவுக்கு அனுப்புகிறேன் — விரைவில் இதே உரையாடலில் பதில் வரும்.",
  },
  cust_abuse: {
    en: "This is useless, stop wasting my time you idiots",
    hinglish: "Bakwas service hai, time waste mat karo",
    hi: "बकवास सर्विस है, मेरा टाइम बर्बाद मत करो",
    ta: "மோசமான சேவை, என் நேரத்தை வீணாக்காதீர்கள்",
  },
  handoff_abuse: {
    en: "I understand you're frustrated. I'll ask a person from our delivery desk to help you here.",
    hinglish: "Main samajhta hoon aap pareshaan hain. Delivery desk se koi aapki madad karega.",
    hi: "मैं समझता हूँ आप परेशान हैं। डिलीवरी डेस्क से कोई आपकी मदद करेगा।",
    ta: "உங்கள் வருத்தம் புரிகிறது. டெலிவரி குழுவில் ஒருவர் இங்கே உதவுவார்.",
  },
  reminder: {
    en: "Just a gentle reminder about your {brand} order. Reply here and I'll book a new delivery in under a minute.",
    hinglish: "Aapke {brand} order ka ek reminder. Yahan reply kijiye, ek minute mein nayi delivery book kar doonga.",
    hi: "आपके {brand} ऑर्डर का एक रिमाइंडर। यहाँ जवाब दें, एक मिनट में नई डिलीवरी बुक कर दूँगा।",
    ta: "உங்கள் {brand} ஆர்டர் பற்றிய நினைவூட்டல். இங்கே பதிலளியுங்கள், ஒரு நிமிடத்தில் புதிய டெலிவரி பதிவு செய்கிறேன்.",
  },
  ops_hello: {
    en: "Hi {name}, {agent} here from the Dellivery desk. Sorry for the trouble — I can book a delivery for Saturday morning if that suits you?",
    hinglish: "Hi {name}, main {agent}, Dellivery desk se. Takleef ke liye sorry — Saturday subah delivery book kar doon?",
    hi: "नमस्ते {name}, मैं {agent}, Dellivery डेस्क से। असुविधा के लिए क्षमा — शनिवार सुबह डिलीवरी बुक कर दूँ?",
    ta: "வணக்கம் {name}, நான் {agent}, Dellivery டெஸ்கில் இருந்து. சிரமத்திற்கு மன்னிக்கவும் — சனிக்கிழமை காலை டெலிவரி பதிவு செய்யலாமா?",
  },
  cust_ops_ok: { en: "Ok Saturday morning is fine", hinglish: "Theek hai, Saturday subah chalega", hi: "ठीक है, शनिवार सुबह चलेगा", ta: "சரி, சனிக்கிழமை காலை பரவாயில்லை" },
  ops_done: {
    en: "Booked for Saturday morning ✅ Thanks for your patience, {name}.",
    hinglish: "Saturday subah ke liye book ho gaya ✅ Shukriya {name}.",
    hi: "शनिवार सुबह के लिए बुक हो गया ✅ धन्यवाद {name}।",
    ta: "சனிக்கிழமை காலைக்கு பதிவு செய்யப்பட்டது ✅ நன்றி {name}.",
  },
};

const SLOT_WORDS: Record<Lang, Record<string, string>> = {
  en: { morning: "morning (9 am–1 pm)", evening: "evening (4–8 pm)" },
  hinglish: { morning: "subah (9–1 baje)", evening: "shaam (4–8 baje)" },
  hi: { morning: "सुबह (9–1 बजे)", evening: "शाम (4–8 बजे)" },
  ta: { morning: "காலை (9–1 மணி)", evening: "மாலை (4–8 மணி)" },
};

const NAMES = ["Kavya Sharma", "Sneha Yadav", "Karthik Pillai", "Aarav Mehta", "Priya Iyer", "Rohan Gupta", "Ananya Reddy", "Vikram Singh", "Meera Nair", "Arjun Rao", "Divya Krishnan", "Rahul Verma", "Lakshmi Subramanian", "Imran Khan", "Pooja Joshi", "Sanjay Patil", "Fatima Shaikh", "Nikhil Bose", "Harini Venkatesh", "Aditya Kulkarni"];
const BRANDS = ["The Souled Store", "Bombay Shaving Co", "boAt", "Lenskart Lite", "Sugar Cosmetics", "Snitch", "Wakefit", "Plum", "Mamaearth", "Bewakoof"];
const CITIES: [string, string][] = [["Bengaluru", "560038"], ["Mumbai", "400013"], ["Delhi", "110033"], ["Chennai", "600040"], ["Pune", "411014"], ["Lucknow", "226010"], ["Hyderabad", "500081"], ["Coimbatore", "641018"]];
const ITEMS = [["SKU8413", "Kurta"], ["SKU9087", "Trimmer"], ["SKU2201", "Wireless earbuds"], ["SKU5530", "Lipstick set"], ["SKU7712", "Memory foam pillow"], ["SKU3305", "Graphic tee"], ["SKU6620", "Face serum"]];
const REMARKS: Record<string, string[]> = {
  CUSTOMER_NOT_REACHABLE: ["Phone switched off, no answer at door", "Customer not answering calls"],
  ADDRESS_ISSUE: ["Pincode mismatch with locality", "House number missing"],
  FUTURE_DELIVERY_REQUESTED: ["Customer asked to deliver later", "Customer travelling"],
  CUSTOMER_REFUSED: ["Customer refused at door", "Customer says not ordered"],
  COD_NOT_READY: ["Cash not ready", "Customer asked to come back with change"],
};

// Scenario mix: mostly rescues, plus every edge case the desk must see.
const PLAN: { sc: Scenario; lang: Lang }[] = [
  ...(["en", "hinglish", "hi", "ta", "en", "hinglish", "hi", "en"] as Lang[]).map((lang) => ({ sc: "reattempt" as const, lang })),
  ...(["en", "ta", "hinglish", "hi"] as Lang[]).map((lang) => ({ sc: "future" as const, lang })),
  ...(["en", "hinglish", "hi", "ta", "en"] as Lang[]).map((lang) => ({ sc: "address" as const, lang })),
  ...(["en", "hinglish", "hi", "ta"] as Lang[]).map((lang) => ({ sc: "prepaid" as const, lang })),
  ...(["en", "hi", "ta"] as Lang[]).map((lang) => ({ sc: "rto" as const, lang })),
  ...(["en", "hinglish"] as Lang[]).map((lang) => ({ sc: "optout" as const, lang })),
  ...(["en", "hinglish"] as Lang[]).map((lang) => ({ sc: "refund_handoff" as const, lang })),
  { sc: "abuse_handoff", lang: "en" },
  ...(["hi", "en"] as Lang[]).map((lang) => ({ sc: "noreply" as const, lang })),
  ...(["en", "ta", "hinglish"] as Lang[]).map((lang) => ({ sc: "active" as const, lang })),
  ...(["en", "hi"] as Lang[]).map((lang) => ({ sc: "confirming" as const, lang })),
  { sc: "takeover", lang: "hinglish" },
  { sc: "takeover", lang: "en" },
  { sc: "takeover_resolved", lang: "ta" },
];

const REASON_FOR: Record<Scenario, string[]> = {
  reattempt: ["CUSTOMER_NOT_REACHABLE"],
  future: ["FUTURE_DELIVERY_REQUESTED"],
  address: ["ADDRESS_ISSUE"],
  prepaid: ["COD_NOT_READY"],
  rto: ["CUSTOMER_REFUSED"],
  optout: ["CUSTOMER_NOT_REACHABLE", "COD_NOT_READY"],
  refund_handoff: ["CUSTOMER_REFUSED", "CUSTOMER_NOT_REACHABLE"],
  abuse_handoff: ["CUSTOMER_NOT_REACHABLE"],
  noreply: ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE"],
  active: ["CUSTOMER_NOT_REACHABLE", "COD_NOT_READY", "ADDRESS_ISSUE"],
  confirming: ["FUTURE_DELIVERY_REQUESTED", "CUSTOMER_NOT_REACHABLE"],
  takeover: ["CUSTOMER_REFUSED", "ADDRESS_ISSUE"],
  takeover_resolved: ["CUSTOMER_NOT_REACHABLE"],
};

interface Msg { direction: "in" | "out"; author: "customer" | "bot" | "ops" | "system"; text: string; at: Date; meta?: Record<string, unknown> }
interface Ev { type: string; payload: Record<string, unknown>; at: Date }
interface Write { key: string; action: string; payload: Record<string, unknown>; status: string; attempts: number; http: number | null; error: string | null; at: Date; updated: Date }

function fill(s: string, vars: Record<string, string | number>) {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}
function dayLabel(d: Date) {
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString: url, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined });
  const client = await pool.connect();
  const now = Date.now();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM llm_usage WHERE conversation_id IN (SELECT id FROM conversations WHERE tms_key_id = $1)`, [KEY]);
    await client.query(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE tms_key_id = $1)`, [KEY]);
    await client.query(`DELETE FROM events WHERE tms_key_id = $1`, [KEY]);
    await client.query(`DELETE FROM tms_writes WHERE tms_key_id = $1`, [KEY]);
    await client.query(`DELETE FROM opt_outs WHERE tms_key_id = $1`, [KEY]);
    await client.query(`DELETE FROM conversations WHERE tms_key_id = $1`, [KEY]);
    await client.query(`DELETE FROM shipments WHERE tms_key_id = $1`, [KEY]);
    await client.query(
      `INSERT INTO tms_keys (id, key_enc, label, source) VALUES ($1, 'fixture-not-a-real-key', 'UI fixtures', 'demo')
       ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, source = EXCLUDED.source`,
      [KEY],
    );

    for (let i = 0; i < PLAN.length; i++) {
      const { sc, lang } = PLAN[i];
      const n = i + 1;
      const id = `fx${String(n).padStart(3, "0")}${hex(5)}`;
      const awb = `DLVFX${100000 + n}`;
      const ndrId = `NDRFX${String(n).padStart(5, "0")}`;
      const reason = pick(REASON_FOR[sc]);
      const name = NAMES[i % NAMES.length];
      const first = name.split(" ")[0];
      const brand = BRANDS[(i * 3) % BRANDS.length];
      const [city, pin] = lang === "ta" ? pick([CITIES[3], CITIES[7]]) : pick(CITIES);
      const cod = pick([399, 499, 649, 749, 899, 1299, 1899]);
      const [sku, item] = pick(ITEMS);
      const phone = `9${Math.floor(100000000 + rand() * 899999999)}`;
      const remark = pick(REMARKS[reason]);
      // Spread over the last ~3 days, newest first for the open ones so the queue looks live.
      const openish = ["active", "confirming", "takeover", "noreply", "refund_handoff", "abuse_handoff"].includes(sc);
      const startMs = now - (openish ? (5 + rand() * 180) * 60_000 : (40 + rand() * 4200) * 60_000);
      let t = startMs;
      const step = (minMs: number, maxMs: number) => (t += minMs + rand() * (maxMs - minMs));
      const at = () => new Date(t);
      const vars = { name: first, brand, awb, cod, city, pin, badpin: pin.slice(0, 5) } as Record<string, string | number>;
      const tomorrow = new Date(startMs + 86400_000);
      const dayAfter = new Date(startMs + 2 * 86400_000);

      const msgs: Msg[] = [];
      const evs: Ev[] = [];
      const writes: Write[] = [];
      let status = "active";
      let outcome: string | null = null;
      let takeoverBy: string | null = null;
      let takeoverAt: Date | null = null;
      let handoffReason: string | null = null;
      let firstReplyAt: Date | null = null;
      let resolvedAt: Date | null = null;
      let reminderSentAt: Date | null = null;
      const state: Record<string, unknown> = { step: "start" };

      const bot = (key: string, extra: Record<string, string | number> = {}, template = key) => {
        const before = t;
        step(2_000, 6_000);
        const text = fill(T[key][lang], { ...vars, ...extra });
        const afterCustomer = msgs.at(-1)?.author === "customer";
        msgs.push({ direction: "out", author: "bot", text, at: at(), meta: afterCustomer ? { template, turn_ms: t - before } : { template } });
        evs.push({ type: "message_out", payload: { author: "bot", preview: text.slice(0, 60) }, at: at() });
      };
      const cust = (key: string, extra: Record<string, string | number> = {}, gapMin = 1, gapMax = 25) => {
        step(gapMin * 60_000, gapMax * 60_000);
        const text = fill(T[key][lang], { ...vars, ...extra });
        const channel = voice ? "voice" : "chat";
        msgs.push({ direction: "in", author: "customer", text, at: at(), meta: { channel } });
        if (!firstReplyAt) firstReplyAt = at();
        evs.push({ type: "message_in", payload: { preview: "(masked)", channel }, at: at() });
      };
      // Mirrors the engine: decisions are { kind, ...detail } and land after the TMS calls of the same turn.
      const dec = (kind: string, detail: Record<string, unknown> = {}) => {
        step(20, 120);
        evs.push({ type: "decision", payload: { kind, ...detail }, at: at() });
      };
      const decide = (intent: string, extra: Record<string, unknown> = {}) => {
        step(300, 1500);
        dec("understood", { intents: [intent], lang });
        if (rand() < 0.3) {
          dec("llm_understood", { intent, dayOffset: extra.dayOffset ?? null, weekday: null, slot: extra.slot ?? null });
          llm("understand");
        }
        if (extra.date) dec("slot_proposed", { dayOffset: extra.dayOffset ?? 1, slot: extra.slot, date: extra.date });
      };
      const llmRows: { purpose: string; at: Date }[] = [];
      const llm = (purpose: string) => llmRows.push({ purpose, at: at() });
      // A few chats were escalated to a voice call; their customer turns come in as speech.
      const voice = sc === "reattempt" && n % 4 === 0;

      // TMS write with a realistic mix of transient failures, so the timeline shows retries and verification.
      const tmsWrite = (action: string, path: string, payload: Record<string, unknown>) => {
        const key = `ndr-${hex(8)}-${action}-${hex(6)}`;
        const pattern = pick(["ok", "ok", "ok", "500-then-ok", "429-then-ok", "timeout-verified", "replayed"] as const);
        const start = new Date(t);
        let attempts = 0;
        const call = (http: number | null, extra: Record<string, unknown> = {}) => {
          attempts++;
          step(150, 900);
          evs.push({
            type: "tms_call",
            payload: { method: "POST", path, action, http_status: http, attempt: attempts, idempotency_key: key, latency_ms: Math.round(120 + rand() * 700), ...extra },
            at: at(),
          });
        };
        let replayed = false;
        let verified = false;
        if (pattern === "500-then-ok") {
          call(500, { error_code: "INTERNAL_ERROR", retry_in_ms: 800 });
          step(800, 1600);
          call(200);
        } else if (pattern === "429-then-ok") {
          call(429, { error_code: "RATE_LIMITED", retry_after_s: 2 });
          step(2000, 2600);
          call(200);
        } else if (pattern === "timeout-verified") {
          call(null, { error_code: "timeout" });
          step(400, 900);
          verified = true;
          evs.push({ type: "tms_call", payload: { method: "GET", path: `/v1/shipments/${awb}`, http_status: 200, attempt: 1, idempotency_key: key, verified_by_read: true, latency_ms: 180, note: "verify_after_ambiguous_write" }, at: at() });
        } else if (pattern === "replayed") {
          call(500, { error_code: "INTERNAL_ERROR" });
          step(300, 600);
          evs.push({ type: "tms_call", payload: { method: "GET", path: `/v1/shipments/${awb}`, http_status: 200, attempt: 1, idempotency_key: key, latency_ms: 160, note: "verify_after_ambiguous_write" }, at: at() });
          step(700, 1400);
          replayed = true;
          call(200, { replayed: true });
        } else {
          call(200);
        }
        step(100, 400);
        evs.push({ type: "tms_write", payload: { action, idempotency_key: key, result: "succeeded", attempts, replayed, verified_by_read: verified }, at: at() });
        writes.push({ key, action, payload, status: "succeeded", attempts, http: 200, error: null, at: start, updated: at() });
        if (pattern === "replayed" && rand() < 0.5) {
          evs.push({ type: "tms_write_deduped", payload: { action, idempotency_key: key, result: "cached", attempts: 0, note: "Customer confirmed twice: the ledger already had this write, nothing sent" }, at: at() });
        }
      };

      step(-((3 + rand() * 12) * 60_000), -((1 + rand()) * 60_000)); // NDR lands a few minutes before the first message
      evs.push({ type: "ndr_received", payload: { ndr_id: ndrId, reason_code: reason, courier_remark: remark, attempt_no: 1 + Math.floor(rand() * 2), via: pick(["poll", "poll", "webhook"]) }, at: at() });
      t = startMs;
      evs.push({ type: "conversation_started", payload: { language: lang, channel: "web_chat" }, at: at() });
      dec("conversation_started", { reason, lang, openQuestion: reason === "ADDRESS_ISSUE" ? "address" : reason === "COD_NOT_READY" ? "prepaid_or_slot" : reason === "CUSTOMER_REFUSED" ? "still_want" : "slot" });
      if (voice) evs.push({ type: "voice_call_started", payload: { reason: "customer asked for a call" }, at: at() });
      bot("greet");

      const slotAsk = () => bot("ask_slot");
      if (sc === "reattempt" || sc === "future" || sc === "confirming" || sc === "takeover_resolved") {
        if (sc !== "takeover_resolved") {
          slotAsk();
          const future = sc === "future";
          cust(future ? "cust_future" : "cust_slot");
          const d = future ? dayAfter : tomorrow;
          const slotKey = future ? "morning" : "evening";
          decide("reattempt", { date: d.toISOString().slice(0, 10), slot: slotKey });
          if (rand() < 0.3) llm("intent_fallback");
          dec("confirmation_requested", { action: { type: "reattempt", date: d.toISOString().slice(0, 10), slot: slotKey, dayOffset: future ? 2 : 1 } });
          bot("confirm_slot", { date: dayLabel(d), slot: SLOT_WORDS[lang][slotKey] });
          state.pending = { action: "reattempt", date: d.toISOString().slice(0, 10), slot: slotKey };
          if (sc === "confirming") {
            status = "awaiting_confirmation";
          } else {
            cust("yes", {}, 0.2, 3);
            const act = { type: "reattempt", date: d.toISOString().slice(0, 10), slot: slotKey, dayOffset: future ? 2 : 1 };
            tmsWrite("reattempt", `/v1/shipments/${awb}/reattempt`, { date: act.date, slot: slotKey });
            dec("understood", { intents: ["confirm_yes"], lang });
            dec("write_requested", { action: act });
            dec("write_succeeded", { action: act });
            bot("booked", { date: dayLabel(d), slot: SLOT_WORDS[lang][slotKey] });
            status = "resolved";
            outcome = "reattempt";
            resolvedAt = at();
          }
        } else {
          // Customer went quiet, the bot handed off, a desk agent took over and closed it.
          step(30 * 60_000, 35 * 60_000);
          bot("reminder");
          reminderSentAt = at();
          evs.push({ type: "reminder_sent", payload: { after_minutes: 30 }, at: at() });
          step(60 * 60_000, 62 * 60_000);
          handoffReason = "no_reply_after_reminder";
          evs.push({ type: "handoff", payload: { reason: handoffReason }, at: at() });
          step(5 * 60_000, 20 * 60_000);
          takeoverBy = "fatima";
          takeoverAt = at();
          evs.push({ type: "takeover", payload: { by: "fatima" }, at: at() });
          msgs.push({ direction: "out", author: "system", text: "Fatima from the Dellivery desk joined the chat", at: at() });
          step(20_000, 60_000);
          msgs.push({ direction: "out", author: "ops", text: fill(T.ops_hello[lang], { ...vars, agent: "Fatima" }), at: at(), meta: { user: "fatima" } });
          cust("cust_ops_ok", {}, 3, 15);
          const sat = new Date(startMs + 3 * 86400_000);
          tmsWrite("reattempt", `/v1/shipments/${awb}/reattempt`, { date: sat.toISOString().slice(0, 10), slot: "morning", note: "booked by desk" });
          step(20_000, 60_000);
          msgs.push({ direction: "out", author: "ops", text: fill(T.ops_done[lang], vars), at: at(), meta: { user: "fatima" } });
          status = "resolved";
          outcome = "reattempt";
          resolvedAt = at();
        }
      } else if (sc === "address") {
        bot("ask_address");
        cust("cust_address");
        decide("provide_address");
        dec("pincode_rejected", { pincode: pin.slice(0, 5), reason: "invalid" });
        bot("bad_pin");
        cust("cust_pin", {}, 0.5, 4);
        step(300, 900);
        evs.push({ type: "tms_call", payload: { method: "GET", path: `/v1/pincodes/${pin}`, http_status: 200, attempt: 1, latency_ms: 140 }, at: at() });
        evs.push({ type: "pincode_checked", payload: { pincode: pin, valid: true, serviceable: true }, at: at() });
        decide("provide_pincode");
        dec("address_proposed", { line1: "(masked)", landmark: "SBI ATM", city, pincode: pin });
        dec("confirmation_requested", { action: { type: "address_update", landmark: "SBI ATM", city, pincode: pin } });
        bot("confirm_address");
        cust("yes", {}, 0.2, 3);
        tmsWrite("address", `/v1/shipments/${awb}/address`, { line1: "Flat ••• , ••••• Apartments, Sector ••", landmark: "SBI ATM", city, pincode: pin });
        dec("understood", { intents: ["confirm_yes"], lang });
        dec("write_succeeded", { action: { type: "address_update", city, pincode: pin } });
        bot("address_done");
        status = "resolved";
        outcome = "address_update";
        resolvedAt = at();
      } else if (sc === "prepaid") {
        bot("ask_cod");
        cust("cust_prepaid");
        decide("want_prepaid");
        dec("confirmation_requested", { action: { type: "prepaid" } });
        bot("confirm_prepaid");
        cust("yes", {}, 0.2, 3);
        tmsWrite("payment_mode", `/v1/shipments/${awb}/payment-mode`, { mode: "prepaid" });
        dec("understood", { intents: ["confirm_yes"], lang });
        dec("write_succeeded", { action: { type: "prepaid" } });
        bot("prepaid_done");
        status = "resolved";
        outcome = "prepaid";
        resolvedAt = at();
      } else if (sc === "rto") {
        bot("ask_refused");
        cust("cust_refuse");
        decide("never_ordered");
        dec("refusal_check", { kind: "never_ordered" });
        dec("confirmation_requested", { action: { type: "rto", reason: "customer_says_not_ordered" } });
        bot("confirm_rto");
        cust("yes", {}, 0.2, 3);
        tmsWrite("rto", `/v1/shipments/${awb}/rto`, { reason: "customer_says_not_ordered" });
        dec("understood", { intents: ["confirm_yes"], lang });
        dec("write_succeeded", { action: { type: "rto", reason: "customer_says_not_ordered" } });
        bot("rto_done");
        status = "resolved";
        outcome = "rto";
        resolvedAt = at();
      } else if (sc === "optout") {
        cust("stop", {}, 1, 10);
        tmsWrite("opt_out", `/v1/shipments/${awb}/opt-out`, {});
        decide("opt_out");
        dec("opted_out", { tmsAcknowledged: true });
        evs.push({ type: "opt_out", payload: {}, at: at() });
        bot("optout_ack");
        status = "opted_out";
        outcome = "opt_out";
        resolvedAt = at();
      } else if (sc === "refund_handoff" || sc === "abuse_handoff") {
        if (reason === "CUSTOMER_REFUSED") bot("ask_refused");
        else slotAsk();
        cust(sc === "refund_handoff" ? "cust_refund" : "cust_abuse", {}, 1, 8);
        decide(sc === "refund_handoff" ? "discount_or_refund_ask" : "abuse");
        if (sc === "refund_handoff") dec("no_promise", { count: 1 });
        else dec("closed_abuse", {});
        bot(sc === "refund_handoff" ? "handoff_refund" : "handoff_abuse");
        handoffReason = sc === "refund_handoff" ? "refund_or_discount_request" : "abusive_language";
        evs.push({ type: "handoff", payload: { reason: handoffReason }, at: at() });
        status = "handed_off";
      } else if (sc === "noreply") {
        step(30 * 60_000, 31 * 60_000);
        bot("reminder");
        reminderSentAt = at();
        evs.push({ type: "reminder_sent", payload: { after_minutes: 30 }, at: at() });
        step(60 * 60_000, 61 * 60_000);
        handoffReason = "no_reply_after_reminder";
        evs.push({ type: "handoff", payload: { reason: handoffReason }, at: at() });
        status = "handed_off";
      } else if (sc === "active") {
        if (reason === "COD_NOT_READY") bot("ask_cod");
        else if (reason === "ADDRESS_ISSUE") bot("ask_address");
        else slotAsk();
      } else if (sc === "takeover") {
        if (reason === "CUSTOMER_REFUSED") bot("ask_refused");
        else bot("ask_address");
        cust("cust_refund", {}, 1, 6);
        decide("discount_or_refund_ask");
        dec("no_promise", { count: 1 });
        bot("handoff_refund");
        handoffReason = "refund_or_discount_request";
        evs.push({ type: "handoff", payload: { reason: handoffReason }, at: at() });
        step(60_000, 4 * 60_000);
        takeoverBy = "ritu";
        takeoverAt = at();
        evs.push({ type: "takeover", payload: { by: "ritu" }, at: at() });
        msgs.push({ direction: "out", author: "system", text: "Ritu from the Dellivery desk joined the chat", at: at() });
        step(20_000, 60_000);
        msgs.push({ direction: "out", author: "ops", text: fill(T.ops_hello[lang], { ...vars, agent: "Ritu" }), at: at(), meta: { user: "ritu" } });
        status = "handed_off";
      }

      // Long waits (reminder, hand-off) can push a recent conversation past "now"; slide it back so nothing is in the future.
      const maxT = Math.max(...msgs.map((m) => m.at.getTime()), ...evs.map((e) => e.at.getTime()));
      const shift = Math.max(0, maxT - (now - 60_000));
      if (shift > 0) {
        const back = (d: Date | null) => (d ? new Date(d.getTime() - shift) : d);
        for (const m of msgs) m.at = back(m.at)!;
        for (const e of evs) e.at = back(e.at)!;
        for (const w of writes) {
          w.at = back(w.at)!;
          w.updated = back(w.updated)!;
        }
        for (const l of llmRows) l.at = back(l.at)!;
        takeoverAt = back(takeoverAt);
        firstReplyAt = back(firstReplyAt);
        resolvedAt = back(resolvedAt);
        reminderSentAt = back(reminderSentAt);
      }
      const startAt = new Date(startMs - shift);

      for (const l of llmRows) {
        await client.query(
          `INSERT INTO llm_usage (conversation_id, model, purpose, input_tokens, output_tokens, cost_inr, latency_ms, created_at)
           VALUES ($1, 'fixture-model', $2, $3, $4, $5, $6, $7)`,
          [id, l.purpose, 380 + Math.floor(rand() * 400), 30 + Math.floor(rand() * 60), (0.04 + rand() * 0.1).toFixed(6), 400 + Math.floor(rand() * 900), l.at],
        );
      }

      const lastIn = [...msgs].reverse().find((m) => m.direction === "in")?.at ?? null;
      const lastOut = [...msgs].reverse().find((m) => m.direction === "out")?.at ?? null;
      const updatedAt = new Date(Math.max(...msgs.map((m) => m.at.getTime()), ...evs.map((e) => e.at.getTime())));
      state.step = status;

      await client.query(
        `INSERT INTO shipments (awb, tms_key_id, ndr_id, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount,
           customer_name, phone, phone_hash, preferred_language, address, items, tms_status, raw, ingested_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19)`,
        [
          awb, KEY, ndrId, brand, reason, remark, 1, new Date(startAt.getTime() - 3 * 3600_000), outcome === "prepaid" ? "PREPAID_PENDING" : "COD", cod,
          name, phone, `fixture-${hex(16)}`, rand() < 0.5 ? lang : null,
          JSON.stringify({ line1: `${100 + Math.floor(rand() * 800)}, ${pick(["Civil Lines", "Gandhi Nagar", "Sector 12", "Anna Nagar", "Koramangala 5th Block"])}`, landmark: rand() < 0.5 ? "Near City Hospital" : null, city, pincode: pin }),
          JSON.stringify([{ sku, name: item, qty: 1 }]),
          outcome === "reattempt" ? "REATTEMPT_SCHEDULED" : outcome === "rto" ? "RTO_CONFIRMED" : "NDR",
          JSON.stringify({ fixture: true }),
          new Date(startAt.getTime() - 5 * 60_000),
        ],
      );
      await client.query(
        `INSERT INTO conversations (id, tms_key_id, awb, ndr_id, brand, reason_code, language, status, outcome, state, source, channel_token,
           takeover_by, takeover_at, started_at, first_reply_at, resolved_at, last_inbound_at, last_outbound_at, reminder_sent_at, handoff_reason, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'demo',$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [id, KEY, awb, ndrId, brand, reason, lang, status, outcome, JSON.stringify(state), `fixture-${id}`, takeoverBy, takeoverAt, startAt, firstReplyAt, resolvedAt, lastIn, lastOut, reminderSentAt, handoffReason, updatedAt],
      );
      if (outcome) evs.push({ type: "resolved", payload: { outcome, status }, at: resolvedAt ?? updatedAt });
      for (const m of msgs) {
        await client.query(
          `INSERT INTO messages (conversation_id, direction, author, text, language, meta, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, m.direction, m.author, m.text, m.author === "system" ? null : lang, JSON.stringify(m.meta ?? {}), m.at],
        );
      }
      evs.sort((a, b) => a.at.getTime() - b.at.getTime());
      for (const e of evs) {
        await client.query(`INSERT INTO events (tms_key_id, awb, conversation_id, type, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [KEY, awb, id, e.type, JSON.stringify(e.payload), e.at]);
      }
      for (const w of writes) {
        await client.query(
          `INSERT INTO tms_writes (idempotency_key, tms_key_id, awb, action, payload, status, attempts, last_http_status, last_error, response, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [w.key, KEY, awb, w.action, JSON.stringify(w.payload), w.status, w.attempts, w.http, w.error, JSON.stringify({ ok: true }), w.at, w.updated],
        );
      }
      if (status === "opted_out") {
        await client.query(`INSERT INTO opt_outs (phone_hash, awb, tms_key_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [`fixture-optout-${id}`, awb, KEY]);
      }
    }
    await client.query("COMMIT");
    console.log(`seeded ${PLAN.length} fixture conversations under tms_key_id='${KEY}'`);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
