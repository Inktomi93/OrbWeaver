import type { EndpointFeatures } from "@orb/contracts/inference";
import type { FactRow } from "#lib";

/** Optional rate overrides preserve the required base pair at the declared write boundary. */
export function pricingSiblings(path: string, folded: EndpointFeatures, declared: EndpointFeatures | undefined): FactRow["siblings"] {
  const pricing = folded.pricing;
  if (pricing === undefined || declared?.pricing !== undefined || !path.startsWith("pricing.")) {
    return {};
  }
  return { "features.pricing.inputPerMTok": pricing.inputPerMTok, "features.pricing.outputPerMTok": pricing.outputPerMTok };
}
