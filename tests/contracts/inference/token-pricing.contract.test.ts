// @subject packages/contracts/src/inference/usage.ts
// The route price is one schema three readers share: the stored parser of `message_variants.cost_details.pricing`, the
// connection's declared price and the cost fold. A price with no steps is still the price it was, a step parses and
// round-trips, and the fold's choice of step is strictly-greater on the prompt length. A dated step takes over from its
// first instant, and a modality billed apart is charged only on the tokens the provider reported for it.
import type { GenerationUsage, TokenPricing } from "@orb/contracts/inference";
import { costDetailsSchema, estimatedCostOf, projectGenerationUsage, ratesFor, tokenPricingSchema } from "@orb/contracts/inference";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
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
  expect(ratesFor(STEPPED, 100_000, FROZEN_AT_MS)).toEqual({ inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 });
  // A step that states no cache rate keeps the base's; one that states it uses its own.
  expect(ratesFor(STEPPED, 100_001, FROZEN_AT_MS)).toEqual({ inputPerMTok: 2, outputPerMTok: 8, cacheReadPerMTok: 0.1 });
  expect(ratesFor(STEPPED, 500_000, FROZEN_AT_MS)).toEqual({ inputPerMTok: 2, outputPerMTok: 8, cacheReadPerMTok: 0.1 });
  expect(ratesFor(STEPPED, 500_001, FROZEN_AT_MS)).toEqual({ inputPerMTok: 3, outputPerMTok: 12, cacheReadPerMTok: 0.3 });
});

test("a price with no steps answers every prompt length at its own rates", () => {
  expect(ratesFor(FLAT, 5_000_000, FROZEN_AT_MS)).toEqual(FLAT);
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

const STEP_FROM = "2027-01-01";
const STEP_AT = Date.parse(`${STEP_FROM}T00:00:00Z`);
const DATED: TokenPricing = { ...FLAT, datedSteps: [{ from: STEP_FROM, inputPerMTok: 2, outputPerMTok: 8 }] };
const AUDIO_SPLIT: TokenPricing = { ...FLAT, inputByModality: { audio: { inputPerMTok: 3 } } };

test("a stored price with a modality rate or a dated step round-trips, and one the schema cannot read is refused", () => {
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: DATED })).toEqual({ totalUsd: 0.01, pricing: DATED });
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: AUDIO_SPLIT })).toEqual({ totalUsd: 0.01, pricing: AUDIO_SPLIT });
  expect(tokenPricingSchema.safeParse({ ...FLAT, inputByModality: { speech: { inputPerMTok: 3 } } }).success).toBe(false);
  // No wire reports a cache read's modality, so a modality rate states no cache rate.
  expect(tokenPricingSchema.safeParse({ ...FLAT, inputByModality: { audio: { inputPerMTok: 3, cacheReadPerMTok: 0.3 } } }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [{ from: "January 1, 2027", inputPerMTok: 2, outputPerMTok: 8 }] }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [] }).success).toBe(false);
});

test("a dated step is the price from its first instant on, and a step states its own cache rate or none", () => {
  expect(ratesFor(DATED, 10, STEP_AT - 1)).toEqual({ inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 });
  // The step replaces the whole price: the base's cache rate does not carry into a step that states none.
  expect(ratesFor(DATED, 10, STEP_AT)).toEqual({ inputPerMTok: 2, outputPerMTok: 8 });
});

const UNCACHED = { tokensIn: 1000, tokensOut: 500, cacheReadTokens: 0, cacheWriteTokens: 0 } as const;

test("a modality billed apart is charged on the provider's own count of it, and the rest at the base rate", () => {
  // 600 x 1 + 400 x 3 + 500 x 4 = 3,800 micro-dollars.
  const audio = estimatedCostOf(
    AUDIO_SPLIT,
    {
      ...UNCACHED,
      tokenDetails: {
        input: [
          { modality: "text", tokens: 600 },
          { modality: "audio", tokens: 400 },
        ],
      },
    },
    FROZEN_AT_MS,
  );
  expect(audio).toMatchObject({ costProvenance: "estimated", costDetails: { promptUsd: 0.0018, completionUsd: 0.002, pricing: AUDIO_SPLIT } });
  expect(audio.costUsd).toBeCloseTo(0.0038, 12);
  // A text turn under the same price pays the base rate throughout: 1,000 x 1 + 500 x 4.
  const text = estimatedCostOf(AUDIO_SPLIT, { ...UNCACHED, tokenDetails: { input: [{ modality: "text", tokens: 1000 }] } }, FROZEN_AT_MS);
  expect(text.costUsd).toBeCloseTo(0.003, 12);
});

test("a modality-split price records no cost where the turn cannot say which rate it owes", () => {
  // No reported split: the turn may have carried audio.
  expect(estimatedCostOf(AUDIO_SPLIT, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS)).toEqual({
    costUsd: null,
    costDetails: null,
    costProvenance: "unrecorded",
  });
  // Audio with a cache read: the split does not say which rate the cached tokens owe.
  const cachedAudio = { ...UNCACHED, cacheReadTokens: 100, tokenDetails: { input: [{ modality: "audio" as const, tokens: 400 }] } };
  expect(estimatedCostOf(AUDIO_SPLIT, cachedAudio, FROZEN_AT_MS).costProvenance).toBe("unrecorded");
  // The control: the same cached turn with no audio in it is priced.
  const cachedText = { ...cachedAudio, tokenDetails: { input: [{ modality: "text" as const, tokens: 1000 }] } };
  expect(estimatedCostOf(AUDIO_SPLIT, cachedText, FROZEN_AT_MS).costProvenance).toBe("estimated");
});

test("an estimate on a dated price uses the price in force when the turn ran", () => {
  expect(estimatedCostOf(DATED, { ...UNCACHED, tokenDetails: null }, STEP_AT - 1).costUsd).toBeCloseTo(0.003, 12);
  expect(estimatedCostOf(DATED, { ...UNCACHED, tokenDetails: null }, STEP_AT).costUsd).toBeCloseTo(0.006, 12);
});

test("two estimated rows on different dated steps or modality rates share no price", () => {
  const later: TokenPricing = { ...FLAT, datedSteps: [{ from: "2027-02-01", inputPerMTok: 2, outputPerMTok: 8 }] };
  expect(projectGenerationUsage([usageRow(DATED), usageRow(later)]).costDetails).not.toHaveProperty("pricing");
  expect(projectGenerationUsage([usageRow(DATED), usageRow(structuredClone(DATED))]).costDetails?.pricing).toEqual(DATED);
  const dearer: TokenPricing = { ...FLAT, inputByModality: { audio: { inputPerMTok: 4 } } };
  expect(projectGenerationUsage([usageRow(AUDIO_SPLIT), usageRow(dearer)]).costDetails).not.toHaveProperty("pricing");
});

test("with several dated steps the latest one in force is the price, whatever order they are listed in", () => {
  const stepped: TokenPricing = {
    ...FLAT,
    datedSteps: [
      { from: "2027-03-01", inputPerMTok: 3, outputPerMTok: 12 },
      { from: STEP_FROM, inputPerMTok: 2, outputPerMTok: 8 },
    ],
  };
  for (const pricing of [stepped, { ...stepped, datedSteps: stepped.datedSteps?.toReversed() }]) {
    expect(ratesFor(pricing, 10, STEP_AT - 1)).toEqual({ inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 });
    expect(ratesFor(pricing, 10, Date.parse("2027-02-01T00:00:00Z"))).toEqual({ inputPerMTok: 2, outputPerMTok: 8 });
    expect(ratesFor(pricing, 10, Date.parse("2027-03-01T00:00:00Z"))).toEqual({ inputPerMTok: 3, outputPerMTok: 12 });
  }
});

test("a prompt-length step's own modality rate replaces the base's, and a step that states none keeps it", () => {
  const stepped: TokenPricing = {
    ...AUDIO_SPLIT,
    tiers: [
      { minPromptTokens: 100, inputPerMTok: 2, outputPerMTok: 8, inputByModality: { audio: { inputPerMTok: 5 } } },
      { minPromptTokens: 1000, inputPerMTok: 2, outputPerMTok: 8 },
    ],
  };
  expect(ratesFor(stepped, 100, FROZEN_AT_MS).inputByModality).toEqual({ audio: { inputPerMTok: 3 } });
  expect(ratesFor(stepped, 101, FROZEN_AT_MS).inputByModality).toEqual({ audio: { inputPerMTok: 5 } });
  expect(ratesFor(stepped, 1001, FROZEN_AT_MS).inputByModality).toEqual({ audio: { inputPerMTok: 3 } });
});
