// The warning every wire raises when a service tier other than the route's standard one served a turn: no route price
// carries a tier, so the cost is recorded at the standard rate. Each wire finds its own tier; the sentence is one. Only a
// route that states its standard tier (`features.serviceTierStandard`) prices one tier; a router bills and reports the tier it
// was asked for, so it states none and never warns.

import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "#contract";

/** The warning for a turn `tier` served, or `null` when `tier` is absent, the route states no standard tier, or `tier` is the
 *  standard one (compared without case). */
export function servedTierWarning(tier: string | null | undefined, connection: Pick<Resolved, "route" | "features">): ResolvedWarning | null {
  const standard = connection.features.serviceTierStandard;
  if (standard === undefined || tier === undefined || tier === null || tier.toLowerCase() === standard.toLowerCase()) {
    return null;
  }
  return {
    code: WARNING_CODE.serviceTierPricedStandard,
    value: tier,
    route: connection.route,
    message: `the ${tier} service tier served this turn; its cost is recorded at the standard rate`,
  };
}
