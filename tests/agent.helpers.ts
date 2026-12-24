// Shared fixtures for the agent tests (not a test file itself).
import { resolveBrandConfig, type BrandConfig } from "@/lib/brands/config";
import { handleCustomerMessage, startConversation } from "@/lib/agent/engine";
import type { AgentContext, AgentPorts, AgentState, ExecuteResult, LlmUnderstandInput, LlmUnderstanding, NluMode, PendingAction, TurnResult } from "@/lib/agent/types";
import type { ReasonCode } from "@/lib/tms/types";

export const MON_10 = new Date("2026-12-28T04:30:00.000Z"); // Monday 10:00 IST
export const MON_13 = new Date("2026-12-28T07:30:00.000Z"); // Monday 13:00 IST
export const MON_21 = new Date("2026-12-28T15:30:00.000Z"); // Monday 21:00 IST (all of today's slots over)
export const THU_10 = new Date("2026-12-31T04:30:00.000Z"); // Thursday 10:00 IST
export const SAT_10 = new Date("2027-01-02T04:30:00.000Z"); // Saturday 10:00 IST

export function makeCtx(reason: ReasonCode, over: Omit<Partial<AgentContext>, "brand"> & { brandCfg?: Partial<BrandConfig> } = {}): AgentContext {
  const { brandCfg, ...rest } = over;
  return {
    awb: "DLV1234567890",
    brand: "Snitch",
    brandConfig: resolveBrandConfig("Snitch", brandCfg ?? null),
    reason,
    courierRemark: "Phone switched off",
    codAmount: 549,
    itemName: "Kurta",
    customerFirstName: "Kavya Sharma",
    currentAddress: { line1: "108, Civil Lines", city: "Mumbai", pincode: "400013" },
    preferredLanguage: null,
    now: MON_10,
    ...rest,
  };
}

export interface FakePorts extends AgentPorts {
  writes: PendingAction[];
  optOutCalls: number;
  pincodeCalls: string[];
  llmInputs: LlmUnderstandInput[];
}

export function makePorts(opts: {
  execute?: (a: PendingAction) => ExecuteResult;
  checkPincode?: (pin: string) => { valid: boolean; serviceable: boolean } | null;
  understand?: (i: LlmUnderstandInput) => LlmUnderstanding | null | Promise<LlmUnderstanding | null>;
  nluMode?: NluMode;
  llmTimeoutMs?: number;
} = {}): FakePorts {
  const p: FakePorts = {
    writes: [],
    optOutCalls: 0,
    pincodeCalls: [],
    llmInputs: [],
    async checkPincode(pin) {
      p.pincodeCalls.push(pin);
      if (opts.checkPincode) return opts.checkPincode(pin);
      if (!/^\d{6}$/.test(pin)) return { valid: false, serviceable: false };
      return { valid: true, serviceable: !pin.startsWith("9") };
    },
    async execute(a) {
      p.writes.push(a);
      return opts.execute ? opts.execute(a) : { ok: true };
    },
    async optOut() {
      p.optOutCalls++;
      return { ok: true };
    },
  };
  if (opts.nluMode) p.nluMode = opts.nluMode;
  if (opts.llmTimeoutMs) p.llmTimeoutMs = opts.llmTimeoutMs;
  if (opts.understand) {
    const u = opts.understand;
    p.understand = async (i) => {
      p.llmInputs.push(i);
      return u(i);
    };
  }
  return p;
}

export interface Run {
  state: AgentState;
  opening: string[];
  turns: TurnResult[];
  last: TurnResult;
  ports: FakePorts;
}

export async function run(ctx: AgentContext, messages: string[], ports: FakePorts = makePorts()): Promise<Run> {
  const start = startConversation(ctx);
  let state = start.state;
  const turns: TurnResult[] = [];
  for (const m of messages) {
    const r = await handleCustomerMessage(ctx, state, m, ports);
    state = r.state;
    turns.push(r);
  }
  return { state, opening: start.replies, turns, last: turns[turns.length - 1], ports };
}

export const allText = (r: Run) => [...r.opening, ...r.turns.flatMap((t) => t.replies)].join("\n");
