// An embedding or rerank call prices its input and any per-request fee. A flat token rate cannot price a mixed-modality
// request; missing counts or rates remain unknown, and a provider-reported charge wins over configured estimates.

import type { CostUsage, TokenPricing } from "@orb/contracts/inference";
import { ratesFor, TOKENS_PER_MTOK, unpricedCost } from "@orb/contracts/inference";
import { z } from "zod";
import { reportedCountSchema } from "#src/contract/wire-vocabulary.ts";
import type { MeasuredCost } from "./turn-report.ts";

/** The two fields every embeddings-shaped reply states beside its data: the model that served it and the counts it billed.
 *  A malformed one reads as unreported (`null`), never as a failed reply; `usage` keeps its other keys, a router's
 *  `cost` among them ({@link embeddingCostOf}'s `measured`). */
export const embeddingReplyShape = {
  model: z.string().min(1).nullish().catch(null),
  usage: z
    .looseObject({ ["prompt_tokens"]: reportedCountSchema, ["total_tokens"]: reportedCountSchema })
    .nullish()
    .catch(null),
};

// One embedding call's charge inputs; `at` (epoch ms) picks the price in force when the call ran.
interface EmbeddingCharge {
  readonly promptTokens: number | null;
  // How many times the price's per-request fee applies: one for an embedding call, a rerank's search units, or `null`
  // where the provider reported no count.
  readonly requestUnits: number | null;
  readonly pricing: TokenPricing | undefined;
  readonly measured: MeasuredCost | null;
  readonly textOnly: boolean;
  readonly at: number;
}

export function embeddingCostOf({ promptTokens, requestUnits, pricing, measured, textOnly, at }: EmbeddingCharge): CostUsage {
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
  const rates = ratesFor(pricing, promptTokens, at);
  const fee = rates.perRequestUsd ?? 0;
  if (fee > 0 && requestUnits === null) {
    return unpricedCost("count-unknown");
  }
  const promptUsd = (promptTokens * rates.inputPerMTok) / TOKENS_PER_MTOK;
  const totalUsd = promptUsd + fee * (requestUnits ?? 0);
  return { costUsd: totalUsd, costDetails: { totalUsd, promptUsd, pricing }, costProvenance: "estimated" };
}
