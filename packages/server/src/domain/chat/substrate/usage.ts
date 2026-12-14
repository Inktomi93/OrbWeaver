import type { TokenProvenance } from "@orb/contracts/chat";
import type { CostDetails, CostUsage } from "@orb/contracts/inference";
import { UNRECORDED_PROVENANCE, UNSTATED_REASON, unpricedCost, unpricedReasonOf } from "@orb/contracts/inference";

/** A cost from loose stored columns: a figure with a priced provenance keeps its breakdown; anything else is unrecorded,
 *  for the reason its sidecar gives or, written before reasons were kept, `unstated`. */
export function costUsageOf(costUsd: number | null, costProvenance: TokenProvenance, costDetails: CostDetails | null): CostUsage {
  if (costUsd === null || costProvenance === UNRECORDED_PROVENANCE) {
    return unpricedCost(unpricedReasonOf(costDetails) ?? UNSTATED_REASON);
  }
  return { costUsd, costProvenance, costDetails: costDetails !== null && "unpricedReason" in costDetails ? null : costDetails };
}

/** The mark a stored reasoning count carries: `unrecorded` with no count, else the stated mark, and a count no mark was
 *  stated for is the wire's own (`measured`), as an unmarked token count reads. */
export function reasoningMarkOf(count: number | null | undefined, stated: TokenProvenance | undefined): TokenProvenance {
  return count === null || count === undefined ? UNRECORDED_PROVENANCE : (stated ?? "measured");
}
