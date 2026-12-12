// The warning every wire raises when a service tier other than the route's standard one served a turn: no route price
// carries a tier, so the cost is recorded at the standard rate. Each wire reads its own reply's tier, because the vendor
// spellings differ; the fallback and the sentence are one. Only a route that states its standard tier
// (`features.serviceTierStandard`) prices one tier; a router bills and reports the tier it was asked for, so it states none
// and never warns.

import { WARNING_CODE } from "@orb/contracts/inference";
import { scrubbedText } from "#backends/http";
import type { ProviderScrubSet, Resolved, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";

// A request tier that asks for the account's own setting names no tier; a reply then states the tier that served it.
const ACCOUNT_TIER = "auto";

// The warning for a turn `tier` served, or `null` when `tier` is absent, the route states no standard tier, or `tier` is the
// standard one (compared without case). The tier is the server's own word, so it is scrubbed of `secrets` before either
// field quotes it.
function servedTierWarning(tier: string | undefined, connection: Pick<Resolved, "route" | "features">, secrets: ProviderScrubSet): ScrubbedWarning | null {
  const standard = connection.features.serviceTierStandard;
  if (standard === undefined || tier === undefined || tier.toLowerCase() === standard.toLowerCase()) {
    return null;
  }
  const served = scrubbedText(tier, secrets);
  return {
    code: WARNING_CODE.serviceTierPricedStandard,
    value: served,
    route: connection.route,
    message: ownText`the ${served} service tier served this turn; its cost is recorded at the standard rate`,
  };
}

/** The warning for a turn priced at the standard rate while another tier served it, or none. The reply's `reported` tier
 *  is the truth; with no report, the tier the sent body `asked` for stands in, unless it asked for the account's own
 *  setting. */
export function servedTierWarnings(
  reported: string | null | undefined,
  asked: unknown,
  connection: Pick<Resolved, "route" | "features">,
  secrets: ProviderScrubSet,
): readonly ScrubbedWarning[] {
  const stated = typeof asked === "string" && asked !== ACCOUNT_TIER ? asked : undefined;
  const warning = servedTierWarning(reported ?? stated, connection, secrets);
  return warning === null ? [] : [warning];
}
