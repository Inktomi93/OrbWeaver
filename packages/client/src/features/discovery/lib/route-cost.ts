// How discovery's model-routing readouts print a cost: the stats op's figure includes spend a route's configured price
// estimated, so a figure with an estimated share carries the mark every estimated figure here wears, and its origin
// says how much of it was estimated.

const MONEY_PRECISION = 2;
/** The word a route's cost line opens with. */
export const ROUTE_COST_LEAD = "Cost:";
export const ROUTE_COST_ESTIMATED_MARK = "~";
export const ROUTE_COST_REPORTED = "reported by providers";
export const ROUTE_COST_ESTIMATED = "estimated from configured prices";

/** A dollar figure at the readouts' precision. */
export function routeMoney(value: number): string {
  return `$${value.toFixed(MONEY_PRECISION)}`;
}

/** A recorded cost, marked when some of it was estimated. */
export function markedRouteCost(costUsd: number, estimatedCostUsd: number | null): string {
  return `${(estimatedCostUsd ?? 0) > 0 ? ROUTE_COST_ESTIMATED_MARK : ""}${routeMoney(costUsd)}`;
}

/** Where a recorded cost came from: providers' reports, configured prices, or both. */
export function routeCostOrigin(costUsd: number, estimatedCostUsd: number | null): string {
  const estimated = estimatedCostUsd ?? 0;
  if (estimated <= 0) {
    return ROUTE_COST_REPORTED;
  }
  return estimated >= costUsd ? ROUTE_COST_ESTIMATED : `${ROUTE_COST_ESTIMATED_MARK}${routeMoney(estimated)} of it ${ROUTE_COST_ESTIMATED}`;
}
