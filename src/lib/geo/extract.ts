// Pulls candidate place phrases out of a free-text customer message in English, Hindi (Devanagari),
// Hinglish or Tamil. It only proposes phrases; suggestPincodes decides whether they are places by
// looking them up. Biased against false positives: chat words, times, house/flat details and
// landmark phrases ("near Forum mall") are never offered.

export interface Mention {
  text: string;
  /** 3 = after "in/at/mein/-il", 2 = an address segment or the whole short message, 1 = weaker cue. */
  priority: number;
}

const LATIN_STOP = new Set(
  `i me my mine myself we us our you your he him his she her it its they them their this that these those
  a an the and or but so if then than also too very just only not no yes yeah yep ya ok okay okk k sure it's its im i'm
  am is are was were be been being do does did done have has had will would can could should shall may might
  please pls plz kindly thanks thank thankyou thx hello hi hey dear sir madam mam maam ji bhai bhaiya didi namaste vanakkam
  live living lives stay staying stays reside residing moved shift shifted shifting come coming came go going went
  send sent deliver delivered delivery deliveries order ordered orders parcel package courier product item
  address addr adress pincode pin code zip postal post location place area locality village district state country
  house home ghar office work flat room floor building tower wing plot door gate
  today tomorrow tmrw tmw tonight yesterday morning evening afternoon night noon day days week weekend month time
  monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun am pm
  after before between around later now soon early late next last first second
  stop cancel cancelled refund return returned call calling wrong right correct incorrect sahi galat
  number phone mobile contact cod cash payment pay paid amount money rupees rs
  near nearby opp opposite behind beside next front side road street lane cross main
  hai hain hoon hu hun hu tha thi the raha rahi rahe rehta rehti rehte rahta rahti rahte rehna rahna
  mera meri mere hum ham humara hamara humari hamari aap aapka aapki apna apni tum tera teri
  kal parso parson aaj abhi baad pehle shaam sham subah subha dopahar raat
  haan han ha haa nahi nahin nai na mat theek thik thek achha accha acha bilkul
  bhejo bhej bhejna bhejiye do dena dijiye dijie karo kar kijiye karna karein
  pata wala wali wale waala waali waale jagah yahan yaha wahan waha idhar udhar
  mein me mai mei main par pe se ke ki ka ko paas pass nazdeek najdeek samne saamne peeche andar bahar tak
  sheher shahar gaon gali mohalla
  for of with by on about as up down out over under off again once what which who whom whose when where why how
  all any both each few more most other some such own same can't cant don't dont won't wont didn't didnt isn't
  wasn't doesn't doesnt there here get got give gave take took make made know knew think want wanted need needed
  tell told say said ask asked see saw look find found use used try tried keep let help show turn put bring
  good better best bad worse worst great nice fine happy sorry new old big small little long short high low
  thing things way people man woman boy girl guy friend family mother father brother sister son daughter wife husband
  joke fun funny love like hate story question answer problem issue reason because since until while still already
  never ever always sometimes often again soon really actually maybe probably exactly also even much many lot lots
  one two three four five six seven eight nine ten hundred thousand half
  jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september
  october november december
  dopehar dupahar dophar dopaher subha savere sawere raat rat kab kaise kya kyu kyun kaun kidhar kitna kitne
  wait waiting hold rakh rakho rakhna lo le lena chutti chhutti leave holiday kaam duty travel travelling safar shaadi
  baje baj tak aur bhi toh to arre arey are yaar ok bas sirf phir fir jaldi der late thoda zyada bahut kaafi
  naan naa enga inga anga irukken irukkiren iruken irukom irukkom veedu veetla pakkathula pakkam kitta illa illai
  aama seri sari nalaikku naalaikku saayangalam kaalaila maalai anuppunga vendam`.split(/\s+/),
);

const DEV_STOP = new Set(
  `मकान फ्लैट गली मार्ग रोड नंबर नं मंदिर दुकान बैंक स्कूल रद्द पैसा पैसे वापस ऑर्डर कैंसल मैं मै में मे हूं हूँ हु है हैं था थी थे रहता रहती रहते रहा रही मेरा मेरी मेरे घर हम हमारा आप आपका कल परसों आज
  शाम सुबह रात दोपहर हाँ हां नहीं ठीक सही गलत पता पास के की का को से पर पे यहाँ यहां वहाँ वहां भेज भेजो भेजिए दो दीजिए
  अभी बाद पहले और या भी तो जी भाई कृपया धन्यवाद नमस्ते पिनकोड पिन कोड शहर गांव गाँव इलाका ऑर्डर डिलीवरी`.split(/\s+/),
);

const TAMIL_STOP = new Set(
  `நீங்கள் நீ அவர் அவர்கள் இது அது என்ன ஏன் எப்போது எங்கே யார் தொல்லை தவறு சரியில்லை பணம் திரும்ப கொடுங்கள் வேண்டும் ஆர்டர் ரத்து கதவு எண் தெரு சாலை கோவில் பள்ளி நான் நாங்கள் நாம் என் எனது என்னுடைய இருக்கிறேன் இருக்கேன் இருக்கோம் இருக்கிறோம் வசிக்கிறேன் நாளை இன்று நேற்று
  மாலை காலை இரவு மதியம் ஆமா ஆம் சரி இல்லை வேண்டாம் அனுப்புங்கள் அனுப்பவும் வீடு வீட்டில் அருகில் பக்கத்தில் பக்கம்
  இங்கே அங்கே முகவரி வாங்க நன்றி தயவுசெய்து ஊரில் ஊர் அலுவலகத்தில் ஆபீஸில் கடையில் வேலையில் பின்கோடு டெலிவரி`.split(/\s+/),
);

/** A phrase containing one of these names a building or landmark, not a locality. */
const LANDMARK = new Set(
  `mall atm hospital clinic school college university temple mandir masjid mosque church gurudwara gurdwara
  petrol pump bank shop store mart fresh hotel restaurant dhaba cafe cinema theatre theater multiplex gym
  apartment apartments apts apt society residency heights tower towers building bldg
  plaza complex hall office factory godown warehouse showroom`.split(/\s+/),
);

/** Transit landmarks are named after their locality: "Kodambakkam station" -> Kodambakkam. */
const TRANSIT = new Set(["station", "railway", "metro", "bus", "stand", "depot", "signal", "junction", "stop", "busstop", "स्टेशन", "ஸ்டேஷன்"]);

const STREET = new Set(["street", "st", "road", "rd", "marg", "lane", "gali", "cross", "main", "salai", "veedhi", "தெரு", "சாலை", "मार्ग", "रोड", "गली"]);

/** Words that are part of place names but never a place on their own. */
const PLACE_PART = new Set(
  `city town nagar colony puram pur layout extension extn east west north south central new old upper lower
  bazar bazaar market road lake park garden gardens hills vihar enclave phase sector block`.split(/\s+/),
);

/** House-level address words: a segment made of these (plus numbers) is not a place. */
const ADDRESS_WORDS = new Set(
  `flat house h no plot floor block sector phase wing room door street lane gali cross main stage road rd`.split(/\s+/),
);

/** Words that may surround a bare place name in a short reply without making it a sentence. */
const FILLER = new Set(
  `my mera meri mere apna apni address addr adress pata location place is its hai hain hoon hu hun ji sir madam
  bhai bhaiya please pls plz thanks ok okay haan han yes the it's है हूं हूँ मेरा पता जी நான் முகவரி`.split(/\s+/),
);

const EN_BEFORE = new Set(["in", "at", "from", "around", "nr", "near", "opp", "opposite", "to", "into", "inside"]);
const WEAK_BEFORE = new Set(["near", "nr", "opp", "opposite", "to"]);
const HI_AFTER = new Set(["mein", "me", "mai", "mei", "main", "mien", "par", "pe", "में", "मे", "पर", "पे"]);
/** "me", "main", "mai", "par", "pe" are English words too; they count as postpositions only in Hinglish. */
const HI_AMBIGUOUS = new Set(["me", "main", "mai", "par", "pe"]);
const HINGLISH_MARKERS = new Set(
  `hai hain hoon hu hun tha thi rehta rehti rehte rahta rahti rahte mera meri mere ghar ka ki ko se kal aaj parso
  nahi nahin haan bhej bhejo bhejna dena karo wala wali hum aap mujhe yahan wahan abhi`.split(/\s+/),
);
const HI_NEAR = new Set(["paas", "pass", "pas", "nazdeek", "najdeek", "samne", "saamne", "पास", "नज़दीक", "नजदीक", "सामने"]);
const TAMIL_NEAR = new Set(["அருகில்", "பக்கத்தில்", "அருகே", "பக்கம்", "எதிரில்"]);
const KE = new Set(["ke", "ki", "के", "की"]);

const DEV_RE = /[\u0900-\u097f]/;
const TAMIL_RE = /[\u0b80-\u0bff]/;

function isStop(token: string): boolean {
  if (TAMIL_RE.test(token)) return TAMIL_STOP.has(token);
  if (DEV_RE.test(token)) return DEV_STOP.has(token);
  return LATIN_STOP.has(token.toLowerCase());
}

function isNumberish(token: string): boolean {
  return /\d/.test(token) && !/[a-z]{3,}/i.test(token.replace(/\d+(st|nd|rd|th)$/i, ""));
}

/** Strips Tamil case endings: கோடம்பாக்கத்தில் -> கோடம்பாக்கம், சென்னையில் -> சென்னை, வேலூரில் -> வேலூர். */
export function stripTamilCase(token: string): string {
  const t = token.normalize("NFC");
  const rules: Array<[RegExp, string]> = [
    [/த்தில்$|த்துல$|த்திலே$|த்துக்கு$/, "ம்"],
    [/யில்$|யிலே$|யில$|ல$/, ""],
    [/ிலே$|ில்$|ில$|ுக்கு$|க்கு$/, "்"],
  ];
  for (const [re, rep] of rules) {
    if (re.test(t)) {
      const base = t.replace(re, rep);
      return [...base].length >= 2 ? base.replace(/்்$/, "்") : t;
    }
  }
  return t;
}

function tamilHasCase(token: string): boolean {
  return /(த்தில்|த்துல|யில்|ில்|யிலே|ிலே)$/.test(token.normalize("NFC"));
}

function tokenize(clause: string): string[] {
  return clause
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}.]+$/gu, "").replace(/\.$/, ""))
    .filter(Boolean);
}

/** Trims a candidate: no stopwords at the edges, no house numbers, rejects landmark phrases. */
function clean(tokens: string[]): string | null {
  const lower = (t: string) => t.toLowerCase();
  if (tokens.some((t) => LANDMARK.has(lower(t)))) return null; // "Shanti Apartments", "Forum mall"
  let ts = tokens.filter((t) => !isNumberish(t));
  while (ts.length && (isStop(ts[0]) || ADDRESS_WORDS.has(lower(ts[0])))) ts = ts.slice(1);
  while (ts.length && (isStop(ts[ts.length - 1]) || ADDRESS_WORDS.has(lower(ts[ts.length - 1])))) ts = ts.slice(0, -1);
  while (ts.length > 1 && TRANSIT.has(lower(ts[ts.length - 1]))) ts = ts.slice(0, -1);
  if (!ts.length || ts.length > 4) return null;
  if (ts.some((t) => TRANSIT.has(lower(t)))) return null;
  if (ts.every((t) => PLACE_PART.has(lower(t)))) return null;
  if (ts.some((t) => isStop(t))) return null; // a stopword inside means this is a sentence, not a name
  const text = ts.join(" ");
  if (text.replace(/[^\p{L}]/gu, "").length < 3) return null;
  return text;
}

/** Tamil case endings typed in Latin script: "chennaiyil" -> "chennai", "kodambakkathil" -> "kodambakkam". */
export function stripLatinTamilCase(token: string): string | null {
  const t = token.toLowerCase();
  let m = /^([a-z]{3,}?)(?:aththil|atthil|athil|aththula|attula|athula)$/.exec(t);
  if (m) return m[1] + "am";
  m = /^([a-z]{3,}[aeiou])(?:yil|yile|yila)$/.exec(t);
  if (m) return m[1];
  m = /^([a-z]{4,}[^aeiouy])(?:il|ile)$/.exec(t);
  if (m) return m[1];
  return null;
}

/** Collect up to 3 tokens going left from index `end` (exclusive), stopping at stopwords. */
function takeLeft(ts: string[], end: number): string[] {
  const out: string[] = [];
  for (let i = end - 1; i >= 0 && out.length < 3; i--) {
    const t = ts[i];
    if (isStop(t) || EN_BEFORE.has(t.toLowerCase())) break;
    out.unshift(t);
  }
  return out;
}

/** Collect up to 3 tokens going right from index `start`, stopping at stopwords/cue words. */
function takeRight(ts: string[], start: number): string[] {
  const out: string[] = [];
  for (let i = start; i < ts.length && out.length < 3; i++) {
    const t = ts[i];
    const l = t.toLowerCase();
    if (isStop(t) || EN_BEFORE.has(l) || HI_AFTER.has(l) || KE.has(l)) break;
    out.push(t);
  }
  return out;
}

/**
 * Candidate place phrases in a customer message, most promising first. Examples:
 * "main Kapoorthula mein rehta hoon" -> ["Kapoorthula"];
 * "I live in Koramangla near Forum mall" -> ["Koramangla"];
 * "நான் கோடம்பாக்கத்தில் இருக்கிறேன்" -> ["கோடம்பாக்கம்"].
 */
export function extractMentions(text: string): Mention[] {
  const found = new Map<string, number>();
  const add = (tokens: string[], priority: number) => {
    const c = clean(tokens);
    if (!c) return;
    const k = c.toLowerCase();
    if ((found.get(k) ?? 0) < priority) found.set(k, priority);
    if (!originals.has(k)) originals.set(k, c); // keep the casing of the first sighting
  };
  const originals = new Map<string, string>();
  const input = (text ?? "").normalize("NFC").slice(0, 1000);
  const clauses = input.split(/[,;!?|\n\u0964\u0965]+|\.(?=\s|$)/).map((c) => c.trim()).filter(Boolean);

  const hinglish = tokenize(input).some((t) => HINGLISH_MARKERS.has(t.toLowerCase()));
  for (const clause of clauses) {
    const ts = tokenize(clause);
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      const l = t.toLowerCase();
      // English: "in Koramangala", "at Andheri East", "near Kodambakkam"
      if (EN_BEFORE.has(l)) add(takeRight(ts, i + 1), WEAK_BEFORE.has(l) ? 1 : 3);
      // Hindi/Hinglish postpositions: "Kapurthala mein", "कपूरथला में"
      if (HI_AFTER.has(l) && (!HI_AMBIGUOUS.has(l) || hinglish || /^\p{Lu}/u.test(ts[i - 1] ?? ""))) add(takeLeft(ts, i), 3);
      // "Forum ke paas", "स्टेशन के पास"
      if (KE.has(l) && ts[i + 1] && HI_NEAR.has(ts[i + 1].toLowerCase())) add(takeLeft(ts, i), 1);
      // Tamil: "கோடம்பாக்கத்தில்" (locative case) and "<place> அருகில்"
      if (TAMIL_RE.test(t) && !TAMIL_STOP.has(t) && tamilHasCase(t)) {
        const left = takeLeft(ts, i).filter((x) => TAMIL_RE.test(x));
        add([...left.slice(-1), stripTamilCase(t)], 3);
        add([stripTamilCase(t)], 3);
      }
      if (TAMIL_NEAR.has(t)) add(takeLeft(ts, i), 1);
      // Tamil typed in Latin script ("chennaiyil irukken")
      if (/^[a-z]+$/i.test(t) && !isStop(t)) {
        const base = stripLatinTamilCase(t);
        if (base) add([base], 2);
      }
    }
    // An address segment ("..., Koramangala, Bengaluru") or the whole short message ("Kapoorthula",
    // "mera address Koramangala hai"): only filler words may surround the name.
    let segment = ts.filter((t) => !isNumberish(t));
    // "Gandhi Marg", "காந்தி தெரு", "MG Road": a street, often named after a person, not a locality.
    // "Anna Nagar 2nd Street" keeps "Anna Nagar".
    if (segment.length && STREET.has(segment[segment.length - 1].toLowerCase())) {
      const rest = segment.slice(0, -1);
      segment = rest.length && PLACE_PART.has(rest[rest.length - 1].toLowerCase()) ? rest : [];
    }
    let a = 0;
    let b = segment.length;
    while (a < b && isStop(segment[a])) a++;
    while (b > a && isStop(segment[b - 1])) b--;
    const edges = [...segment.slice(0, a), ...segment.slice(b)];
    if (b - a >= 1 && b - a <= 3 && edges.every((t) => FILLER.has(t.toLowerCase()))) add(segment.slice(a, b), 2);
    // Capitalised Latin words inside a sentence: "Delivery to Andheri East please". The first word of
    // a clause is capitalised anyway, so it does not count.
    let run: string[] = [];
    const flush = () => {
      if (run.length) add(run, 1);
      run = [];
    };
    let runStart = 0;
    ts.forEach((t, i) => {
      if (/^[A-Z][a-z]{2,}/.test(t) && !isStop(t)) {
        if (!run.length) runStart = i;
        run.push(t);
      } else {
        if (runStart === 0 && run.length === 1) run = [];
        flush();
      }
    });
    if (runStart === 0 && run.length === 1) run = [];
    flush();
  }

  return [...found.entries()]
    .map(([k, priority], order) => ({ text: originals.get(k)!, priority, order }))
    .sort((a, b) => b.priority - a.priority || a.order - b.order)
    .map(({ text, priority }) => ({ text, priority }));
}

/** Candidate place phrases from a free-text message (strings only), best first. */
export function extractPlaceMentions(text: string): string[] {
  return extractMentions(text).map((m) => m.text);
}
