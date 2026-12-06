// An embedding prices input only. A flat token rate cannot price a mixed-modality request; missing
// counts or rates remain unknown, and a provider-reported charge wins over configured estimates.

import type { CostUsage, TokenPricing } from "@orb/contracts/inference";
import { ratesFor, TOKENS_PER_MTOK, unpricedCost } from "@orb/contracts/inference";
import type { MeasuredCost } from "#src/contract/v4.ts";

/** One embedding call's charge inputs; `at` (epoch ms) picks the price in force when the call ran. */
interface EmbeddingCharge {
  readonly promptTokens: number | null;
  readonly pricing: TokenPricing | undefined;
  readonly measured: MeasuredCost | null;
  readonly textOnly: boolean;
  readonly at: number;
}

export function embeddingCostOf({ promptTokens, pricing, measured, textOnly, at }: EmbeddingCharge): CostUsage {
  if (measured !== null) {
    return { costUsd: measured.costUsd, costDetails: measured.costDetails, costProvenance: "measured" };
  }
  if (pricing === undefined) {
    return unpricedCost("no-price");
  }
  if (!textOnly) {
    return unpricedCost("media-unpriced");
  }
  if (promptTokens === null) {
    return unpricedCost("count-unknown");
  }
  const promptUsd = (promptTokens * ratesFor(pricing, promptTokens, at).inputPerMTok) / TOKENS_PER_MTOK;
  return { costUsd: promptUsd, costDetails: { totalUsd: promptUsd, promptUsd, pricing }, costProvenance: "estimated" };
}
