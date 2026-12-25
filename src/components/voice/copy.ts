// Call-screen text: buttons, status lines and notices. Always English (see callCopy).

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

/**
 * Buttons and status text on the call screen are always English, whatever the customer speaks:
 * only the conversation itself follows the customer's language (Kartik, 25 Dec).
 */
export function callCopy(): CallCopy {
  return EN;
}
