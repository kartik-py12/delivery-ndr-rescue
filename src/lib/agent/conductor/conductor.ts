// The conductor's turn loop. SKELETON: the conductor helper fills this in (see contract.ts).
import { handleCustomerMessage } from "../engine";
import type { AgentContext, AgentPorts, AgentState, TurnResult } from "../types";

export async function conductorTurn(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<TurnResult> {
  return handleCustomerMessage(ctx, state, text, ports);
}
