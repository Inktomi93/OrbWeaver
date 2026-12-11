// The warning every wire raises when a service tier other than the route's standard one served a turn: no route price
// carries a tier, so the cost is recorded at the standard rate. Each wire finds its own tier; the sentence is one.

import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "#contract";

/** The warning for a turn `tier` served, or `null` when `tier` is absent or is the standard tier (compared without case). */
export function servedTierWarning(tier: string | null | undefined, standard: string, connection: Pick<Resolved, "route">): ResolvedWarning | null {
  if (tier === undefined || tier === null || tier.toLowerCase() === standard.toLowerCase()) {
    return null;
  }
  return {
    code: WARNING_CODE.serviceTierPricedStandard,
    value: tier,
    route: connection.route,
    message: `the ${tier} service tier served this turn; its cost is recorded at the standard rate`,
  };
}
