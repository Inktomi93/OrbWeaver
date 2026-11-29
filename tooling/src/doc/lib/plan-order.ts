// The work order: active plans before parked ones, each group by rank, a plan with no valid rank last in its group,
// ties by path. The one home of the comparator, so `docs/plans/README.md` (`lib/indexes.ts#renderPlanIndex`) and
// every view that sorts by plan read the same order.
import type { PlanState } from "../contract/types.ts";
import { PARKED } from "../contract/vocab.ts";

/** What the order reads of a plan: the plan state and the index summary both carry these. */
interface PlanOrderKey {
  readonly status: string;
  readonly rank: number | null;
  readonly path: string;
}

const UNRANKED = Number.MAX_SAFE_INTEGER;

export function comparePlans(left: PlanOrderKey, right: PlanOrderKey): number {
  return (
    Number(left.status === PARKED) - Number(right.status === PARKED) ||
    (left.rank ?? UNRANKED) - (right.rank ?? UNRANKED) ||
    left.path.localeCompare(right.path)
  );
}

/** The plan slugs in work order. */
export function planOrder(plans: readonly PlanState[]): readonly string[] {
  return plans.toSorted(comparePlans).map((plan) => plan.slug);
}
