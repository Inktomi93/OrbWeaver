// The service tier a turn ran on, said when its cost cannot be priced. Service tiers are out of the model-facts plan
// (docs/plans/model-facts/design.md, "Out, deliberately"), so every price is the standard tier's; a turn served on
// another tier is recorded at that rate and warned.

import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "#contract";

/** The OpenAI body and reply key, also read by the raw-chunk tap. */
export const SERVICE_TIER_KEY = "service_tier";
/** A request tier that asks for the project's setting, which is `default` unless the project changed it. A reply then
 *  states the tier that served it. */
const PROJECT_TIER = "auto";

/** The warning for a turn priced at the standard rate while another tier served it, or none. Only a route that states
 *  its standard tier (`features.serviceTierStandard`) prices one tier; a router bills and reports the tier it was asked
 *  for. The reply's reported tier is the truth; with no report, the tier the connection's merged `extras` asked for
 *  stands in. */
export function servicePricedStandard(reported: string | undefined, connection: Pick<Resolved, "extras" | "features" | "route">): readonly ResolvedWarning[] {
  const standard = connection.features.serviceTierStandard;
  if (standard === undefined) {
    return [];
  }
  const asked = connection.features.mergesExtras ? connection.extras?.[SERVICE_TIER_KEY] : undefined;
  const tier = reported ?? (typeof asked === "string" && asked !== PROJECT_TIER ? asked : undefined);
  if (tier === undefined || tier === standard) {
    return [];
  }
  return [
    {
      code: WARNING_CODE.serviceTierPricedStandard,
      value: tier,
      route: connection.route,
      message: `service tier "${tier}" served this turn; its cost is recorded at the standard rate`,
    },
  ];
}
