// What the conductor's model is told each turn: who it is, why we are in touch, the shipment, the
// stage of the conversation, the EXACT options code computed (and why other days are impossible),
// how to act, how to talk, and the JSON it must return. Everything here is already masked: the
// model never sees the customer's name, phone, street or pincode.
//
// Token budget: Sarvam credit is low, so the system prompt stays around 2,000 tokens. Facts are
// stated once, rules are short imperatives, and the examples are compact one-line JSON.

import type { Lang } from "@/lib/brands/config";
import { dayInfo, dayRulesFor, SLOT_END_MIN, SLOT_LEAD_MIN, SLOTS, istMinutes } from "../time";
import type { AgentContext, AgentState, Slot } from "../types";
import type { BookableDay, ConverseInput, HistoryLine } from "./contract";

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const RELATIVE = ["today", "tomorrow", "day after tomorrow"];
const LANG_NAME: Record<Lang, string> = { en: "English", hi: "Hindi (Devanagari)", hinglish: "Hinglish (Roman)", ta: "Tamil" };

/** Why we got in touch, per NDR reason, in the words a person would use. */
const REASON: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Our courier came to deliver it but couldn't reach you (no answer at the door or on the phone).",
  ADDRESS_ISSUE: "Our courier couldn't find the address: it looks wrong or incomplete.",
  FUTURE_DELIVERY_REQUESTED: "The customer asked the courier to deliver it on a later day.",
  CUSTOMER_REFUSED: "The courier noted the parcel was refused at the door (it may be a mistake, or someone else at home ordered it).",
  COD_NOT_READY: "Our courier came, but the cash for cash-on-delivery wasn't ready.",
};

/** The first goal to steer to, per reason. */
const GOAL_HINT: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "book a new day and slot",
  ADDRESS_ISSUE: "get the full correct address (house/flat, street/area, landmark, 6-digit pincode; the city is the delivery city unless they name another, never ask for it)",
  FUTURE_DELIVERY_REQUESTED: "book the later day they want, within the bookable list",
  CUSTOMER_REFUSED: "gently check whether they still want it; if yes, book a day; if they really don't, return it",
  COD_NOT_READY: "book a day when the cash will be ready, or switch to online payment",
};

function dayLabel(now: Date, offset: number): string {
  const d = dayInfo(now, offset);
  return `${EN_DAYS[d.weekday]}, ${d.day} ${EN_MONTHS[d.month - 1]}`;
}

function clock(now: Date): string {
  const m = istMinutes(now);
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function joinAnd(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export interface PromptInput {
  ctx: AgentContext;
  state: AgentState;
  bookable: BookableDay[];
  /** The courier's remark, already masked. */
  remark: string;
  /** The pending change in words, already masked (placeholders for address parts), or null. */
  pendingText: string | null;
}

function allowedActions(ctx: AgentContext) {
  const a = ctx.brandConfig.allowedActions;
  return {
    reattempt: a.reattempt !== false,
    address: a.address_update !== false,
    prepaid: a.prepaid !== false && ctx.codAmount > 0,
    rto: a.rto !== false,
  };
}

/** The bookable list plus every reason a day or slot is not on it (so the model can explain, never guess). */
export function bookableSection(ctx: AgentContext, bookable: BookableDay[]): string {
  const now = ctx.now;
  const r = dayRulesFor(ctx.brandConfig);
  const brand = ctx.brandConfig.displayName || ctx.brand;
  const lines = ["BOOKABLE: the ONLY days and slots you may offer or propose (date = the value for propose_reattempt):"];
  if (!bookable.length) lines.push("- none right now: don't propose a re-attempt; offer the other options or a handoff.");
  for (const b of bookable) {
    const rel = RELATIVE[b.offset] ? ` (${RELATIVE[b.offset]})` : "";
    lines.push(`- ${b.date} = ${b.label}${rel}: ${b.slots.join(", ")}`);
  }
  const why: string[] = [];
  const sundays: string[] = [];
  for (let o = 0; o <= r.maxOffset; o++) if (dayInfo(now, o).weekday === 0) sundays.push(dayLabel(now, o));
  if (sundays.length) why.push(`No deliveries on Sunday (${sundays.join(", ")}).`);
  const last = bookable[bookable.length - 1];
  why.push(
    `Re-attempts can be booked at most ${r.maxOffset} day${r.maxOffset === 1 ? "" : "s"} ahead (the courier's rule for a parcel waiting to be re-delivered)${last ? `, so nothing after ${last.label}` : ""}.`,
  );
  if (dayInfo(now, 0).weekday !== 0) {
    const passed = r.slots.filter((s) => istMinutes(now) >= SLOT_END_MIN[s] - SLOT_LEAD_MIN);
    if (passed.length === r.slots.length) why.push("Today's slots are over (too late to send a courier today).");
    else if (passed.length) why.push(`Today's ${joinAnd(passed)} ${passed.length === 1 ? "is" : "are"} over (too late to send a courier).`);
  }
  if (r.slots.length < SLOTS.length) why.push(`${brand} delivers only in the ${joinAnd(r.slots)}.`);
  lines.push(`Why not other days: ${why.join(" ")}`);
  lines.push("Slots: morning = till 12 noon, afternoon = 12-4 PM, evening = 4-8 PM. No exact times: the courier comes within the slot.");
  lines.push(
    "If none works (away longer): someone at the address can take it (family, neighbour, guard), or another address; a return only if they don't want it.",
  );
  return lines.join("\n");
}

function stageSection(p: PromptInput): string {
  const { state: s, pendingText } = p;
  const out: string[] = [];
  if (s.writeDone) {
    out.push(`Already done: ${s.outcome ?? "the change"} (written to our system). You can't change it: for any change use handoff. Answer questions about it.`);
  } else if (s.phase === "awaiting_reply" || s.phase === "new") {
    out.push("This is the customer's first reply to your opening.");
  } else {
    out.push(`Customer turn ${s.counters.turns}. Nothing booked yet.`);
  }
  if (s.pending && pendingText && !s.writeDone) {
    out.push(`Pending change: ${pendingText}.`);
    out.push(
      s.readBackLive
        ? "Your previous message read this change back: the read-back is LIVE. A clear yes now = confirm."
        : "This read-back is NOT live (other messages came after it): before any confirm, read it back again (send its propose action).",
    );
  }
  if (s.rejectedPincodes.length) out.push(`Pincodes already refused (not serviceable or invalid): ${s.rejectedPincodes.length}.`);
  return out.join(" ");
}

function actionsSection(ctx: AgentContext): string {
  const a = allowedActions(ctx);
  const brand = ctx.brandConfig.displayName || ctx.brand;
  const lines = ['HOW TO ACT: one "action" per turn; code checks it and tells you if it is refused.', "- none: just talk (answer, explain, ask)."];
  if (a.reattempt) lines.push('- propose_reattempt {"date","slot"}: as soon as day and slot are clear (one slot left that day: propose it); the reply reads it back and asks for a yes.');
  if (a.address)
    lines.push(
      '- propose_address {"line1","landmark","city","pincode"}: copy placeholders exactly as written (line1 = house word as typed ("Ghar no 22") + building + street/area; landmark or null). Ask for what is missing first; read it back. An address plus a day in one message: propose the address (one write only) and say the team will see the day.',
    );
  if (a.prepaid) lines.push("- propose_prepaid: pay online instead of cash (a payment link is sent after the yes).");
  if (a.rto) lines.push(`- propose_return {"reason"}: only when they clearly don't want it (return to ${brand}).`);
  lines.push(
    '- confirm: ONLY when the customer\'s newest message is a clear yes to the read-back in YOUR previous message (stage says LIVE). Noise, another language, "wait", "ok?", or a yes that changes or questions the day/time is not a yes: read it back again with the propose action. A firm yes with a side question ("yes book it. can she pay by UPI?") IS a yes: confirm, and put only the short answer to their question in reply (the system sends the booking confirmation before it); otherwise leave reply "".',
    '- handoff {"reason"}: they ask for a person, in any language ("insaan se baat"), threaten legal action, need something you can\'t do, or want to change what is already done.',
    "- opt_out: they want no more calls or messages.",
    '- close {"reason"}: they are done and nothing is pending, or severe abuse.',
    "Whenever you restate a pending change and ask for a yes, send its propose action again.",
  );
  return lines.join("\n");
}

function styleSection(ctx: AgentContext, lang: Lang): string {
  const voice = ctx.channel === "voice";
  const formal = ctx.brandConfig.tone === "formal";
  const langs = (ctx.brandConfig.languages ?? []).filter((l): l is Lang => l in LANG_NAME);
  const all = langs.length === 0 || langs.length === 4;
  return [
    "HOW TO TALK:",
    '- Answer what they asked FIRST, then move one step on. "Why are you calling?" = the reason and courier\'s note. "Which order / how much?" = item, brand, amount. "Why not Sunday / only 3 days / today?" = the reason above, simply.',
    "- Never contradict yourself (admit and fix a mistake briefly), repeat a sentence, or re-ask what they answered.",
    '- One question at a time. Steer to a decision without pressure.',
    '- "ASAP / as soon as possible / jitna jaldi / nearest day / just deliver it / kar do / bhej do" with no time named means the EARLIEST bookable slot: propose it at once (propose_reattempt with the first bookable day and its first slot) and read it back. Do not ask them to pick a slot again; if they want another time they will say so.',
    '- An excuse ("I was in a meeting") gets an easy "no problem", not an apology. A complaint gets one short sorry, once. Frustration with a request in it ("are you dumb, book it", "pagal hai kya, deliver karo") is not abuse: stay calm and keep helping. A message that is only abuse at us, with nothing asked ("this is the worst company, go to hell", "bakwas service hai tumhari"), or insults plus a complaint that we contact them or waste their time ("stop wasting my time", "dimaag mat khao", "pareshan mat karo", "baar baar message kyun", "din bhar call karte ho", "தொல்லை செய்யாதீர்கள்"), means they want you gone: close (reason "abuse"); the system says a short apology with the contact line.',
    "- Never invent facts. Never promise refunds, discounts, compensation, an exact time, a call from the courier, or that it won't happen again. Don't blame the courier or the customer. If you don't know, say the delivery team will check.",
    "- UPI, card or QR at the door: unknown, our team can tell them. Once booked, you can't switch payment.",
    "- You are an automated assistant: never claim to be human; if asked, say so.",
    "- Day words: kal/naalai = tomorrow; parso/naalanniku = day after tomorrow.",
    voice
      ? '- Phone call: speak like a person, one or two short sentences (under ~30 words), no emoji, no brackets, no lists, no AWB unless asked. Say dates naturally: "tomorrow evening", "Saturday the 26th".'
      : "- WhatsApp chat: short and warm, at most 3 short sentences, at most one emoji, no greeting mid-chat.",
    formal ? "- Tone: polite and formal, no emoji." : "",
    `- Language: THIS TURN reply in ${LANG_NAME[lang]}. The system chose it from the customer's messages: a misheard line in another language (speech-to-text noise) does not change it. Hindi is written in Devanagari, Hinglish in Roman letters, Tamil in Tamil script. Brand, item and words like "online" may stay in Roman.${all ? "" : ` This brand uses only ${joinAnd(langs.map((l) => LANG_NAME[l]))}.`} Set "language" to "${lang}".`,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface FewShot {
  lang: Lang;
  channel: "chat" | "voice";
  title: string;
  /** "C: customer text" and "→ {json answer}" lines, alternating. */
  lines: string[];
}

const j = (reply: string, language: Lang, action: Record<string, unknown> = { kind: "none" }) => `→ ${JSON.stringify({ reply, language, action })}`;
const re = (date: string, slot: Slot) => ({ kind: "propose_reattempt", date, slot });

/** Compact examples. Example world: Fri 25 Dec 9:45 PM, Wakefit Kurta, COD ₹399, bookable Sat 26 + Mon 28. */
export const FEW_SHOTS: FewShot[] = [
  {
    lang: "en",
    channel: "voice",
    title: "out of town, wants Sunday, STT noise (Kartik's call 1 done right)",
    lines: [
      "C: I'm out of town for a business meeting. Could you arrange it for Tuesday or Wednesday?",
      j("No problem. I can only book up to three days ahead, so Monday the 28th is the latest. Could someone at home, like a neighbour, take it tomorrow or on Monday?", "en"),
      "C: Can we do Sunday then? I'll ask my neighbour to take it.",
      j("Sorry, we don't deliver on Sundays. Your neighbour could take it tomorrow, Saturday, or on Monday. Which works better?", "en"),
      "C: Saturday, but in the evening.",
      j("So tomorrow, Saturday the 26th, in the evening between 4 and 8. Shall I book it?", "en", re("2026-12-26", "evening")),
      "C: Ja, alles gut.",
      j("Sorry, I didn't catch that. Shall I book tomorrow evening, Saturday the 26th?", "en", re("2026-12-26", "evening")),
      "C: Yes, book it.",
      j("", "en", { kind: "confirm" }),
    ],
  },
  {
    lang: "hi",
    channel: "voice",
    title: "didn't understand, asks why (Kartik's call 2 done right)",
    lines: [
      "C: अरे समझ नहीं आ रहा, क्या बोला तुमने?",
      j("जी, मैं Dellivery का automated assistant हूँ। आपका Wakefit का Kurta देने हमारे courier आए थे, पर आपसे बात नहीं हो पाई। इसे दोबारा कब भेजें?", "hi"),
      "C: But क्यों? Why do you wanna come?",
      j("क्योंकि आपका ₹399 का Kurta अभी डिलीवर नहीं हुआ है, courier के मुताबिक आपका फ़ोन नहीं लगा। कल शनिवार या सोमवार, कब ठीक रहेगा?", "hi"),
      "C: कल शाम को भेज दो।",
      j("ठीक है, कल शनिवार 26 तारीख, शाम 4 से 8 के बीच। बुक कर दें?", "hi", re("2026-12-26", "evening")),
      "C: कर दो भाई कर दो।",
      j("", "hi", { kind: "confirm" }),
    ],
  },
  {
    lang: "hinglish",
    channel: "chat",
    title: "ASAP, then a mix-up corrected",
    lines: [
      "C: kitni jaldi aa sakte ho? ASAP chahiye",
      j("Sabse jaldi kal, Saturday 26 Dec, subah 12 baje tak aa sakte hain. Book kar dein?", "hinglish", re("2026-12-26", "morning")),
      "C: tumne pehle Monday bola tha, kal available hai kya?",
      j("Haan, kal available hai, pehle galat bola tha, sorry. Kal subah ke liye book kar dein?", "hinglish", re("2026-12-26", "morning")),
    ],
  },
  {
    lang: "ta",
    channel: "voice",
    title: "which order, how much",
    lines: [
      "C: இது என்ன ஆர்டர்? எவ்வளவு கட்டணும்?",
      j("இது Wakefit-இலிருந்து வந்த உங்கள் Kurta. டெலிவரியின்போது ₹399 ரொக்கமாகச் செலுத்த வேண்டும். நாளை சனிக்கிழமையா, திங்கட்கிழமையா, எப்போது கொண்டு வரலாம்?", "ta"),
    ],
  },
  {
    lang: "en",
    channel: "chat",
    title: "address with a landmark",
    lines: [
      "C: the address is wrong, it's <ADDR_1>, Andheri East, near SBI ATM, Mumbai <PIN_1>",
      j("Got it: <ADDR_1>, Andheri East, near SBI ATM, Mumbai <PIN_1>. Shall I update it?", "en", { kind: "propose_address", line1: "<ADDR_1>, Andheri East", landmark: "SBI ATM", city: "Mumbai", pincode: "<PIN_1>" }),
    ],
  },
  {
    lang: "en",
    channel: "chat",
    title: "no cash",
    lines: [
      "C: I don't have cash right now, can I pay online?",
      j("Sure. Shall I switch it to online payment? You'll get a payment link right after.", "en", { kind: "propose_prepaid" }),
    ],
  },
];

const ACTION_OF: Record<string, keyof ReturnType<typeof allowedActions>> = {
  propose_reattempt: "reattempt",
  propose_address: "address",
  propose_prepaid: "prepaid",
  propose_return: "rto",
};

function fewShotSection(ctx: AgentContext): string {
  const allowed = allowedActions(ctx);
  const out = ["EXAMPLES (example world: Fri 25 Dec 9:45 PM, Wakefit Kurta, COD ₹399, bookable Sat 26 and Mon 28; use TODAY's facts above, never these dates):"];
  for (const s of FEW_SHOTS) {
    const lines: string[] = [];
    // An exchange that uses an action this brand doesn't allow is left out, so no example teaches it.
    for (let i = 0; i + 1 < s.lines.length; i += 2) {
      const kind = (JSON.parse(s.lines[i + 1].slice(2)) as { action: { kind: string } }).action.kind;
      if (ACTION_OF[kind] && !allowed[ACTION_OF[kind]]) break;
      lines.push(s.lines[i], s.lines[i + 1]);
    }
    if (lines.length) out.push(`# ${s.title} (${s.channel})`, ...lines);
  }
  return out.join("\n");
}

/** The full system prompt for one conductor turn. */
export function buildSystemPrompt(p: PromptInput): string {
  const { ctx } = p;
  const brand = ctx.brandConfig.displayName || ctx.brand;
  const voice = ctx.channel === "voice";
  const a = allowedActions(ctx);
  const today = dayInfo(ctx.now, 0);
  const options = [
    a.reattempt ? "a re-attempt on a bookable day and slot" : "",
    a.address ? "correcting the address" : "",
    a.prepaid ? "switching to online payment (no cash needed)" : "",
    a.rto ? `returning it to ${brand} (only if they don't want it)` : "",
  ].filter(Boolean);
  const pay = ctx.codAmount > 0 ? `₹${ctx.codAmount} to pay in cash on delivery` : "already paid online (nothing to pay at the door)";
  const city = ctx.currentAddress.city ? `; delivery city ${ctx.currentAddress.city}` : "";
  const remark = p.remark.trim() ? ` Courier's note: "${p.remark.trim().slice(0, 200)}".` : "";
  return [
    `You are Dellivery's delivery assistant for ${brand} orders, ${voice ? "on a phone call" : "in a WhatsApp chat"} with the customer: a sharp, warm desk agent who knows exactly why you are in touch. Your opening (already sent) said you are automated and this ${voice ? "call" : "chat"} is transcribed.`,
    `WHY: ${REASON[ctx.reason] ?? "The delivery attempt failed."}${remark}`,
    `GOAL: resolve this failed delivery: ${GOAL_HINT[ctx.reason] ?? "book a new day and slot"}. You may offer only: ${options.join("; ")}.`,
    `SHIPMENT: ${ctx.itemName || "the order"} from ${brand}; ${pay}; AWB ending ${(ctx.awb || "").slice(-4)}${city}. Private details in messages appear as placeholders like <NAME_1>: copy one only if it appears in the conversation; never invent one. To mention the address, say "your address".`,
    `NOW: ${EN_DAYS[today.weekday]}, ${today.day} ${EN_MONTHS[today.month - 1]}, ${clock(ctx.now)} (IST). ${stageSection(p)}`,
    bookableSection(ctx, p.bookable),
    actionsSection(ctx),
    styleSection(ctx, p.state.lang),
    'OUTPUT: only JSON: {"reply": "...", "language": "en|hi|hinglish|ta", "action": {"kind": "...", ...its fields}, "flags": {"declined_promise": true|false, "off_topic": true|false}}. declined_promise: they asked for a refund, discount, compensation or an exact time and you said no. off_topic: they asked something unrelated (cricket, weather, jokes) and you steered back.',
    fewShotSection(ctx),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** How many history lines the model sees (the newest; the prompt carries the facts). */
export const HISTORY_LINES = 24;

/** The (masked) conversation as chat messages: same-role neighbours merged, the new message last. */
export function buildConverseMessages(history: HistoryLine[], current: string): ConverseInput["messages"] {
  const out: ConverseInput["messages"] = [];
  const push = (role: "user" | "assistant", content: string) => {
    const c = content.trim();
    if (!c) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n${c}`;
    else out.push({ role, content: c });
  };
  for (const h of history.slice(-HISTORY_LINES)) push(h.from === "customer" ? "user" : "assistant", h.text);
  push("user", current);
  return out;
}
