// Call-screen text in the conversation's language. Hindi and Tamil need a native speaker's pass.

import type { Lang } from "@/lib/brands/config";

export interface CallCopy {
  incoming: string;
  assistant: (item: string) => string;
  accept: string;
  decline: string;
  micNote: string;
  connecting: string;
  coldStart: string;
  live: string;
  listening: string;
  speaking: string;
  thinking: string;
  you: string;
  agent: string;
  mute: string;
  unmute: string;
  end: string;
  ended: string;
  endedByAgent: string;
  declined: string;
  missed: string;
  backToChat: string;
  micBlocked: string;
  micBlockedHelp: string;
  retry: string;
  noWake: string;
  captionsEmpty: string;
}

const EN: CallCopy = {
  incoming: "Incoming call",
  assistant: (item) => `Automated assistant · about your ${item}`,
  accept: "Accept",
  decline: "Decline",
  micNote: "Accepting asks for your microphone so you can talk to the assistant. We keep a transcript of the call, not the audio.",
  connecting: "Connecting…",
  coldStart: "This is a free-plan prototype: the voice agent may take 10–20 seconds to wake up.",
  live: "On call",
  listening: "Listening",
  speaking: "Speaking",
  thinking: "One moment",
  you: "You",
  agent: "Assistant",
  mute: "Mute",
  unmute: "Unmute",
  end: "End call",
  ended: "Call ended",
  endedByAgent: "The assistant ended the call.",
  declined: "Call declined. You can still reply in the chat any time.",
  missed: "Missed call. You can reply in the chat any time.",
  backToChat: "Back to chat",
  micBlocked: "Microphone is blocked",
  micBlockedHelp: "Allow microphone access for this site in your browser settings, then try again.",
  retry: "Try again",
  noWake: "The voice assistant didn't wake up in time. Please carry on in the chat.",
  captionsEmpty: "Live captions appear here.",
};

const COPY: Record<Lang, CallCopy> = {
  en: EN,
  hinglish: {
    ...EN,
    incoming: "Incoming call",
    assistant: (item) => `Automated assistant · aapke ${item} ke baare mein`,
    decline: "Decline",
    micNote: "Accept karne par microphone ki permission maangi jayegi taaki aap assistant se baat kar sakein. Hum call ka transcript rakhte hain, audio nahi.",
    connecting: "Connect ho raha hai…",
    coldStart: "Yeh free-plan prototype hai: voice agent ko jaagne mein 10–20 second lag sakte hain.",
    live: "Call chal rahi hai",
    listening: "Aapki baari",
    speaking: "Jawab aa raha hai",
    thinking: "Ek second",
    you: "Aap",
    end: "Call khatam karein",
    ended: "Call khatam",
    endedByAgent: "Assistant ne call khatam ki.",
    declined: "Call decline ki gayi. Aap kabhi bhi chat mein reply kar sakte hain.",
    missed: "Missed call. Aap kabhi bhi chat mein reply kar sakte hain.",
    backToChat: "Chat par wapas",
    micBlocked: "Microphone block hai",
    micBlockedHelp: "Browser settings mein is site ke liye microphone allow kijiye, phir dobara try kijiye.",
    retry: "Dobara try karein",
    noWake: "Voice assistant samay par nahi jaaga. Please chat mein jaari rakhiye.",
    captionsEmpty: "Live captions yahan dikhenge.",
  },
  hi: {
    ...EN,
    incoming: "इनकमिंग कॉल",
    assistant: (item) => `ऑटोमेटेड असिस्टेंट · आपके ${item} के बारे में`,
    accept: "स्वीकार करें",
    decline: "अस्वीकार करें",
    micNote: "स्वीकार करने पर माइक्रोफ़ोन की अनुमति माँगी जाएगी ताकि आप असिस्टेंट से बात कर सकें। हम कॉल का ट्रांसक्रिप्ट रखते हैं, ऑडियो नहीं।",
    connecting: "कनेक्ट हो रहा है…",
    coldStart: "यह फ़्री-प्लान प्रोटोटाइप है: वॉइस एजेंट को चालू होने में 10–20 सेकंड लग सकते हैं।",
    live: "कॉल जारी है",
    listening: "आपकी बारी",
    speaking: "जवाब आ रहा है",
    thinking: "एक पल",
    you: "आप",
    agent: "असिस्टेंट",
    mute: "म्यूट",
    unmute: "अनम्यूट",
    end: "कॉल समाप्त करें",
    ended: "कॉल समाप्त",
    endedByAgent: "असिस्टेंट ने कॉल समाप्त की।",
    declined: "कॉल अस्वीकार की गई। आप कभी भी चैट में जवाब दे सकते हैं।",
    missed: "मिस्ड कॉल। आप कभी भी चैट में जवाब दे सकते हैं।",
    backToChat: "चैट पर वापस",
    micBlocked: "माइक्रोफ़ोन ब्लॉक है",
    micBlockedHelp: "ब्राउज़र सेटिंग्स में इस साइट के लिए माइक्रोफ़ोन की अनुमति दें, फिर दोबारा कोशिश करें।",
    retry: "दोबारा कोशिश करें",
    noWake: "वॉइस असिस्टेंट समय पर चालू नहीं हुआ। कृपया चैट में जारी रखें।",
    captionsEmpty: "लाइव कैप्शन यहाँ दिखेंगे।",
  },
  ta: {
    ...EN,
    incoming: "உள்வரும் அழைப்பு",
    assistant: (item) => `தானியங்கி உதவியாளர் · உங்கள் ${item} பற்றி`,
    accept: "ஏற்கவும்",
    decline: "நிராகரிக்கவும்",
    micNote: "ஏற்றால், உதவியாளருடன் பேச உங்கள் மைக்ரோஃபோன் அனுமதி கேட்கப்படும். அழைப்பின் எழுத்துப்படியை மட்டுமே வைத்திருக்கிறோம், ஆடியோவை அல்ல.",
    connecting: "இணைக்கிறது…",
    coldStart: "இது இலவசத் திட்ட முன்மாதிரி: குரல் உதவியாளர் தயாராக 10–20 விநாடிகள் ஆகலாம்.",
    live: "அழைப்பில்",
    listening: "கேட்கிறது",
    speaking: "பேசுகிறது",
    thinking: "ஒரு நிமிடம்",
    you: "நீங்கள்",
    agent: "உதவியாளர்",
    mute: "மியூட்",
    unmute: "அன்மியூட்",
    end: "அழைப்பை முடி",
    ended: "அழைப்பு முடிந்தது",
    endedByAgent: "உதவியாளர் அழைப்பை முடித்தார்.",
    declined: "அழைப்பு நிராகரிக்கப்பட்டது. எப்போது வேண்டுமானாலும் சாட்டில் பதிலளிக்கலாம்.",
    missed: "தவறிய அழைப்பு. எப்போது வேண்டுமானாலும் சாட்டில் பதிலளிக்கலாம்.",
    backToChat: "சாட்டுக்குத் திரும்பு",
    micBlocked: "மைக்ரோஃபோன் தடுக்கப்பட்டுள்ளது",
    micBlockedHelp: "உலாவி அமைப்புகளில் இந்தத் தளத்திற்கு மைக்ரோஃபோனை அனுமதித்து, மீண்டும் முயலவும்.",
    retry: "மீண்டும் முயல்",
    noWake: "குரல் உதவியாளர் நேரத்தில் தயாராகவில்லை. சாட்டில் தொடரவும்.",
    captionsEmpty: "நேரடி தலைப்புகள் இங்கே தோன்றும்.",
  },
};

export function callCopy(lang: Lang): CallCopy {
  return COPY[lang] ?? EN;
}
