// One customer turn, whichever brain runs the conversation (state.engine, fixed at the start).
import { handleCustomerMessage } from "./engine";
import { conductorTurn } from "./conductor/conductor";
import type { AgentContext, AgentPorts, AgentState, TurnResult } from "./types";

export async function handleTurn(ctx: AgentContext, state: AgentState, text: string, ports: AgentPorts): Promise<TurnResult> {
  if (state.engine === "conductor" && ports.converse) return conductorTurn(ctx, state, text, ports);
  return handleCustomerMessage(ctx, state, text, ports);
}
