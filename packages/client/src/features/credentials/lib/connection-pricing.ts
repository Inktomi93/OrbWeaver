import type { EndpointFeatures } from "@orb/contracts/inference";
import type { FactRow } from "#lib";
import { PRICE_TIER_THRESHOLD_PATH } from "#lib";

const FEATURE_PRICING = "features.pricing";
/** The first prompt-length step's own leaves, in the order the schema states them. */
const TIER_FIELDS = ["minPromptTokens", "inputPerMTok", "outputPerMTok", "cacheReadPerMTok", "cacheWritePerMTok"] as const;
const TIER_PREFIX = PRICE_TIER_THRESHOLD_PATH.slice(0, PRICE_TIER_THRESHOLD_PATH.lastIndexOf(".") + 1);

/** The paths a pricing write must set beside the leaf, because the schema needs them together at the declared write
 *  boundary. Declaring one leaf of a price the row states adopts the whole stated price, the list of steps included, so a
 *  write never narrows what the user did not touch. A step is one unit: a leaf of a declared step carries its other
 *  leaves, so Reset removes the step instead of leaving half of it. A step opened fresh starts at the flat price. */
export function pricingSiblings(path: string, folded: EndpointFeatures, declared: EndpointFeatures | undefined): FactRow["siblings"] {
  const pricing = folded.pricing;
  if (pricing === undefined || !path.startsWith("pricing.")) {
    return {};
  }
  const declaredPricing = declared?.pricing;
  const adopted: Record<string, unknown> =
    declaredPricing === undefined
      ? {
          [`${FEATURE_PRICING}.inputPerMTok`]: pricing.inputPerMTok,
          [`${FEATURE_PRICING}.outputPerMTok`]: pricing.outputPerMTok,
          ...(pricing.tiers === undefined ? {} : { [`${FEATURE_PRICING}.tiers`]: pricing.tiers }),
        }
      : {};
  if (!path.startsWith(TIER_PREFIX)) {
    return adopted;
  }
  const declaredTier = declaredPricing?.tiers?.[0];
  if (declaredTier !== undefined) {
    return Object.fromEntries(
      TIER_FIELDS.flatMap((field) => (declaredTier[field] === undefined ? [] : [[`features.${TIER_PREFIX}${field}`, declaredTier[field]]])),
    );
  }
  if (path === PRICE_TIER_THRESHOLD_PATH && pricing.tiers?.[0] === undefined) {
    return {
      ...adopted,
      [`features.${TIER_PREFIX}inputPerMTok`]: pricing.inputPerMTok,
      [`features.${TIER_PREFIX}outputPerMTok`]: pricing.outputPerMTok,
    };
  }
  return adopted;
}
