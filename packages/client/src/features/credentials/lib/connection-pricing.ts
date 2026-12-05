import type { EndpointFeatures } from "@orb/contracts/inference";
import type { FactSibling, FeatureKeys } from "#lib";
import { PRICE_TIER_THRESHOLD_KEYS } from "#lib";

/** The first prompt-length step's own leaves, in the order the schema states them. */
const TIER_FIELDS = ["minPromptTokens", "inputPerMTok", "outputPerMTok", "cacheReadPerMTok", "cacheWritePerMTok"] as const;
const [PRICING_KEY, TIERS_KEY, FIRST_TIER] = PRICE_TIER_THRESHOLD_KEYS;

function isThreshold(keys: FeatureKeys): boolean {
  return keys.length === PRICE_TIER_THRESHOLD_KEYS.length && keys.every((key, at) => key === PRICE_TIER_THRESHOLD_KEYS[at]);
}

/** What a pricing write must set beside the leaf, because the schema needs it together at the declared write boundary.
 *  Declaring one leaf of a price the row states adopts the whole stated price, the list of steps included, so a write
 *  never narrows what the user did not touch. A step is one unit: a leaf of a declared step carries its other leaves, so
 *  Reset removes the step instead of leaving half of it. A step opened fresh starts at the flat price. */
export function pricingSiblings(keys: FeatureKeys, folded: EndpointFeatures, declared: EndpointFeatures | undefined): readonly FactSibling[] {
  const pricing = folded.pricing;
  if (pricing === undefined || keys[0] !== PRICING_KEY) {
    return [];
  }
  const declaredPricing = declared?.pricing;
  const adopted: readonly FactSibling[] =
    declaredPricing === undefined
      ? [
          { keys: ["features", PRICING_KEY, "inputPerMTok"], value: pricing.inputPerMTok },
          { keys: ["features", PRICING_KEY, "outputPerMTok"], value: pricing.outputPerMTok },
          ...(pricing.tiers === undefined ? [] : [{ keys: ["features", PRICING_KEY, TIERS_KEY], value: pricing.tiers } as const]),
          ...(pricing.inputByModality === undefined ? [] : [{ keys: ["features", PRICING_KEY, "inputByModality"], value: pricing.inputByModality } as const]),
          ...(pricing.datedSteps === undefined ? [] : [{ keys: ["features", PRICING_KEY, "datedSteps"], value: pricing.datedSteps } as const]),
        ]
      : [];
  if (keys[1] !== TIERS_KEY) {
    return adopted;
  }
  const declaredTier = declaredPricing?.tiers?.[FIRST_TIER];
  if (declaredTier !== undefined) {
    return TIER_FIELDS.flatMap((field): FactSibling[] =>
      declaredTier[field] === undefined ? [] : [{ keys: ["features", PRICING_KEY, TIERS_KEY, FIRST_TIER, field], value: declaredTier[field] }],
    );
  }
  if (isThreshold(keys) && pricing.tiers?.[FIRST_TIER] === undefined) {
    return [
      ...adopted,
      { keys: ["features", PRICING_KEY, TIERS_KEY, FIRST_TIER, "inputPerMTok"], value: pricing.inputPerMTok },
      { keys: ["features", PRICING_KEY, TIERS_KEY, FIRST_TIER, "outputPerMTok"], value: pricing.outputPerMTok },
    ];
  }
  return adopted;
}
