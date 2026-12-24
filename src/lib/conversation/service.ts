// CONTRACT STUB: the conversation service ties the agent, the TMS client and the database together.
// The real implementation replaces these bodies; the signatures are what the UI and API routes call.

export type Source = "eval" | "live" | "demo";

export interface StartResult {
  conversationId: string;
  messages: { text: string }[];
}

export async function startConversation(_input: { awb: string; tmsApiKey: string; source: Source }): Promise<StartResult> {
  throw new Error("not implemented");
}

/** Delivers one customer message; resolves after the agent has finished acting (including TMS write-back). */
export async function handleInbound(_conversationId: string, _text: string): Promise<{ messages: { text: string }[] }> {
  throw new Error("not implemented");
}

export async function opsTakeover(_conversationId: string, _user: string): Promise<void> {
  throw new Error("not implemented");
}

export async function opsRelease(_conversationId: string, _user: string): Promise<void> {
  throw new Error("not implemented");
}

export async function opsSend(_conversationId: string, _user: string, _text: string): Promise<void> {
  throw new Error("not implemented");
}

/** Creates a demo NDR in the TMS sandbox (or mock) and starts a conversation; returns the customer chat token. */
export async function startDemoConversation(_input: { reasonCode: string; language: string; customerName: string }): Promise<{ conversationId: string; channelToken: string }> {
  throw new Error("not implemented");
}

export interface TickResult {
  remindersSent: number;
  handedOff: number;
  ndrsIngested: number;
  writesRetried: number;
}

/** Periodic work: reminders, hand-offs after silence, NDR polling, retrying pending writes. */
export async function runTick(): Promise<TickResult> {
  throw new Error("not implemented");
}
