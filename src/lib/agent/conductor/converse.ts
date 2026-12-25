// STUB (work/evalsim only; DROP AT MERGE in favour of the conductor helper's converse.ts).
// Same exported signature as the real file on work/conductor, so the eval/sim routes compile here.
// It never calls the network: every turn "fails", so a conductor turn falls back to the rules engine.
import type { LlmAttempt, LlmUsage } from "../llm";
import type { Converser } from "./contract";

export interface ConverserOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (u: LlmUsage) => void;
  onAttempt?: (a: LlmAttempt) => void;
  budgetMs?: { chat: number; voice: number };
  clock?: () => number;
}

export function createSarvamConverser(opts: ConverserOptions): Converser {
  void opts;
  return async () => null;
}
