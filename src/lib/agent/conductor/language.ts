// The reply language for a conductor turn is decided in code, not by the model: on Kartik's Hindi
// call the speech-to-text heard "Christie is here, dear." and a model that follows the newest line
// switches the call to English. Rules: an explicit request wins ("English please", "Hindi mein
// bolo"); a move into Hindi, Hinglish or Tamil needs one message in it; a move from Hindi, Hinglish
// or Tamil into English needs two English messages in a row, so one misheard line can't flip it.
// Hindi in Devanagari and Hinglish in Roman follow the customer's script.
import { detectLanguage } from "../nlu/lang";
import { requestedLanguage, shouldSwitchLanguage } from "../nlu/language-switch";
import type { Lang } from "../types";

export function turnLanguage(current: Lang, raw: string, prevCustomer: string | null): Lang {
  const asked = requestedLanguage(raw, current);
  if (asked) return asked;
  const detected = detectLanguage(raw).lang;
  if (!detected || detected === current) return current;
  if (!shouldSwitchLanguage(current, detected, raw)) return current;
  if (detected === "en" && current !== "en") {
    const prev = prevCustomer ? detectLanguage(prevCustomer).lang : null;
    return prev === "en" ? "en" : current;
  }
  return detected;
}
