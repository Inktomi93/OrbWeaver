// @subject packages/contracts/src/inference/usage.ts
// The route price is one schema three readers share: the stored parser of `message_variants.cost_details.pricing`, the
// connection's declared price and the cost fold. A price with no steps is still the price it was, a step parses and
// round-trips, and the fold's choice of step is strictly-greater on the prompt length.
import type { GenerationUsage, TokenPricing } from "@orb/contracts/inference";
import { costDetailsSchema, projectGenerationUsage, ratesFor, tokenPricingSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const FLAT: TokenPricing = { inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 };
const STEPPED: TokenPricing = {
  ...FLAT,
  tiers: [
    { minPromptTokens: 100_000, inputPerMTok: 2, outputPerMTok: 8 },
    { minPromptTokens: 500_000, inputPerMTok: 3, outputPerMTok: 12, cacheReadPerMTok: 0.3 },
  ],
};

test("a stored price with no steps reads back as the same price, and a stepped price round-trips", () => {
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: FLAT })).toEqual({ totalUsd: 0.01, pricing: FLAT });
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: FLAT }).pricing).not.toHaveProperty("tiers");
  expect(tokenPricingSchema.parse(STEPPED)).toEqual(STEPPED);
});

test.each([
  { why: "a step with no output rate", tier: { minPromptTokens: 100_000, inputPerMTok: 2 } },
  { why: "a step whose threshold is not positive", tier: { minPromptTokens: 0, inputPerMTok: 2, outputPerMTok: 8 } },
  { why: "a step whose threshold is a fraction", tier: { minPromptTokens: 1000.5, inputPerMTok: 2, outputPerMTok: 8 } },
  { why: "a step with a key the schema does not name", tier: { minPromptTokens: 100_000, inputPerMTok: 2, outputPerMTok: 8, discount: 0.5 } },
])("$why is refused", ({ tier }) => {
  expect(tokenPricingSchema.safeParse({ ...FLAT, tiers: [tier] }).success).toBe(false);
});

test("the step is chosen on a prompt strictly longer than its threshold, and the highest threshold passed wins", () => {
  expect(ratesFor(STEPPED, 100_000)).toEqual({ inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 });
  // A step that states no cache rate keeps the base's; one that states it uses its own.
  expect(ratesFor(STEPPED, 100_001)).toEqual({ inputPerMTok: 2, outputPerMTok: 8, cacheReadPerMTok: 0.1 });
  expect(ratesFor(STEPPED, 500_000)).toEqual({ inputPerMTok: 2, outputPerMTok: 8, cacheReadPerMTok: 0.1 });
  expect(ratesFor(STEPPED, 500_001)).toEqual({ inputPerMTok: 3, outputPerMTok: 12, cacheReadPerMTok: 0.3 });
});

test("a price with no steps answers every prompt length at its own rates", () => {
  expect(ratesFor(FLAT, 5_000_000)).toEqual(FLAT);
});

function usageRow(pricing: TokenPricing): GenerationUsage {
  return {
    tokensIn: 10,
    tokensOut: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: null,
    servedModel: null,
    tokenDetails: null,
    costUsd: 0.01,
    costProvenance: "estimated",
    costDetails: { totalUsd: 0.01, pricing },
  };
}

test("two estimated rows keep the price they share, steps included, and drop it when their steps differ", () => {
  expect(projectGenerationUsage([usageRow(STEPPED), usageRow(structuredClone(STEPPED))]).costDetails?.pricing).toEqual(STEPPED);
  // The control: the same base rates with one step moved is a different price, so no shared price is claimed.
  const moved: TokenPricing = { ...STEPPED, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 2, outputPerMTok: 8 }] };
  expect(projectGenerationUsage([usageRow(STEPPED), usageRow(moved)]).costDetails).not.toHaveProperty("pricing");
  // A price that adds a step to the first row's steps is not that price either.
  const longer: TokenPricing = { ...STEPPED, tiers: [...(STEPPED.tiers ?? []), { minPromptTokens: 900_000, inputPerMTok: 4, outputPerMTok: 16 }] };
  expect(projectGenerationUsage([usageRow(STEPPED), usageRow(longer)]).costDetails).not.toHaveProperty("pricing");
  expect(projectGenerationUsage([usageRow(longer), usageRow(STEPPED)]).costDetails).not.toHaveProperty("pricing");
});
