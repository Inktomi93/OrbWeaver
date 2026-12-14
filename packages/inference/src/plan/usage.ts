import type { ChatUsage, NestedUsage, TokenUsage } from "@orb/contracts/inference";
import { reasoningUsageOf } from "@orb/contracts/inference";

export function foldTokenUsage(usage: NestedUsage | undefined): TokenUsage {
  return {
    tokensIn: usage?.inputTokens?.total ?? null,
    tokensOut: usage?.outputTokens?.total ?? null,
    cacheReadTokens: usage?.inputTokens?.cacheRead ?? 0,
    cacheWriteTokens: usage?.inputTokens?.cacheWrite ?? 0,
    ...reasoningUsageOf(usage?.outputTokens?.reasoning, "measured"),
  };
}

/** nested → flat. `cacheRead`/`cacheWrite` default to 0 (a wire that reports no cache has none); the
 *  totals stay `null` when the wire reported nothing at all. */
export function foldNestedUsage(
  usage: NestedUsage | undefined,
  fill: Pick<ChatUsage, "model" | "contextWindow" | "maxOutputTokens">,
): Omit<ChatUsage, "costUsd" | "costDetails" | "costProvenance"> {
  return {
    ...foldTokenUsage(usage),
    servedModel: null,
    tokenDetails: null,
    model: fill.model,
    contextWindow: fill.contextWindow,
    maxOutputTokens: fill.maxOutputTokens,
  };
}
