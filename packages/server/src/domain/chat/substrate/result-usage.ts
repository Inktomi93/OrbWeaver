// domain/chat/substrate/result-usage — the call-level usage facts a completed `ChatResult` reports, in the names the
// domain stores them under. The reply's economics and the generation observation's leg both read this one mapping, so a
// renamed or added result field reaches both or neither.

import type { ChatResult } from "@orb/inference";

export function resultUsageFacts(result: ChatResult): Pick<ChatResult, "ttftMs" | "finishReason" | "stopReason" | "terminalReason"> & {
  readonly modelCalls: number;
  readonly generationId: NonNullable<ChatResult["generationId"]> | null;
} {
  return {
    // The provider's per-turn MODEL-CALL count, renamed across the seam (`numTurns` → `modelCalls`) because "turn" already
    // means a CHAT turn on this side. It is what makes `tokensOut` (a sum over the calls) legible against `maxOutputTokens`.
    modelCalls: result.numTurns,
    ttftMs: result.ttftMs,
    finishReason: result.finishReason,
    stopReason: result.stopReason,
    terminalReason: result.terminalReason,
    generationId: result.generationId ?? null,
  };
}
