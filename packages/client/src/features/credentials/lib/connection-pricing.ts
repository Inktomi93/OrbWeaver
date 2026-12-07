import type { EndpointFeatures, TokenPricing } from "@orb/contracts/inference";
import type { FactSibling, FeatureKeys } from "#lib";
import { PRICE_TIER_THRESHOLD_KEYS } from "#lib";

/** The first prompt-length step's own leaves, in the order the schema states them. */
const TIER_FIELDS = ["minPromptTokens", "inputPerMTok", "outputPerMTok", "cacheReadPerMTok", "cacheWritePerMTok"] as const;
/** The base price's optional parts the editor draws a row for, in the order the schema states them. */
const OPTIONAL_PARTS = ["cacheReadPerMTok", "cacheWritePerMTok", "cacheWrite1hPerMTok", "reasoningPerMTok", "perRequestUsd"] as const;
const [PRICING_KEY, TIERS_KEY, FIRST_TIER] = PRICE_TIER_THRESHOLD_KEYS;

type PricingTier = NonNullable<TokenPricing["tiers"]>[number];

// A step's leaves the editor draws a row for; a step's modality rates have none.
function shownTierOf(tier: PricingTier): Omit<PricingTier, "inputByModality"> {
  const { inputByModality: _unshown, ...leaves } = tier;
  return leaves;
}

function isThreshold(keys: FeatureKeys): boolean {
  return keys.length === PRICE_TIER_THRESHOLD_KEYS.length && keys.every((key, at) => key === PRICE_TIER_THRESHOLD_KEYS[at]);
}

/** What a pricing write must set beside the leaf, because the schema needs it together at the declared write boundary.
 *  Declaring one leaf of a price the row states adopts the rest of that price the editor draws a row for, the optional rates
 *  and the per-request fee and the prompt-length steps included, so a write never narrows what the user did not touch: a
 *  reranker's curated fee survives a declared token rate. A declared price replaces the row's whole price,
 *  so a dated step or a per-modality rate the editor cannot show is never adopted: nothing the user cannot see bills them.
 *  A step is one unit: a leaf of a declared step carries its other leaves, so
 *  Reset removes the step instead of leaving half of it. A step opened fresh starts at the flat price. */
export function pricingSiblings(keys: FeatureKeys, folded: EndpointFeatures, declared: EndpointFeatures | undefined): readonly FactSibling[] {
  const pricing = folded.pricing;
  if (pricing === undefined || keys[0] !== PRICING_KEY) {
    return [];
  }
  const declaredPricing = declared?.pricing;
  // The editor draws the first prompt-length step alone: a later step has no row.
  const firstTier = pricing.tiers?.[FIRST_TIER];
  const shownTier = firstTier === undefined ? undefined : shownTierOf(firstTier);
  const adopted: readonly FactSibling[] =
    declaredPricing === undefined
      ? [
          { keys: ["features", PRICING_KEY, "inputPerMTok"], value: pricing.inputPerMTok },
          { keys: ["features", PRICING_KEY, "outputPerMTok"], value: pricing.outputPerMTok },
          ...OPTIONAL_PARTS.flatMap((part): FactSibling[] =>
            pricing[part] === undefined ? [] : [{ keys: ["features", PRICING_KEY, part], value: pricing[part] }],
          ),
          ...(shownTier === undefined ? [] : [{ keys: ["features", PRICING_KEY, TIERS_KEY], value: [shownTier] } as const]),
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
