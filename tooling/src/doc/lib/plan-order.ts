// The work order as `docs/plans/README.md` prints it (`lib/indexes.ts#renderPlanIndex`): active plans before parked
// ones, each group by rank, a plan with no valid rank last in its group, ties by path. One home for the order, so a
// view that sorts by plan reads the same order the index shows.
import type { PlanState } from "../contract/types.ts";
import { PARKED } from "../contract/vocab.ts";

/** The plan slugs in work order. */
export function planOrder(plans: readonly PlanState[]): readonly string[] {
  const unranked = Number.MAX_SAFE_INTEGER;
  return plans
    .toSorted(
      (left, right) =>
        Number(left.status === PARKED) - Number(right.status === PARKED) ||
        (left.rank ?? unranked) - (right.rank ?? unranked) ||
        left.path.localeCompare(right.path),
    )
    .map((plan) => plan.slug);
}
