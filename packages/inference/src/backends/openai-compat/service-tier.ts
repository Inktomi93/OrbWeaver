// The service tier a turn ran on, said when its cost cannot be priced. Service tiers are not modelled, so every price is
// the standard tier's; a turn served on another tier is recorded at that rate and warned.

import { servedTierWarnings } from "#backends/wire";
import type { ProviderScrubSet, Resolved, ScrubbedWarning } from "#contract";

/** The OpenAI body and reply key, also read by the raw-chunk tap. */
export const SERVICE_TIER_KEY = "service_tier";

/** The warning for a turn priced at the standard rate while another tier served it, or none. The tier the connection's
 *  `extras` asked for stands in for an unreported one only where the route merges `extras` into the body. */
export function servicePricedStandard(
  reported: string | undefined,
  connection: Pick<Resolved, "extras" | "features" | "route">,
  secrets: ProviderScrubSet,
): readonly ScrubbedWarning[] {
  return servedTierWarnings(reported, connection.features.mergesExtras ? connection.extras?.[SERVICE_TIER_KEY] : undefined, connection, secrets);
}
