// @subject packages/contracts/src/inference/usage.ts
// @subject packages/server/src/domain/chat/substrate/usage.ts
// @subject packages/server/src/primitives/inference/index.ts
// The route price is one schema three readers share: the stored parser of `message_variants.cost_details.pricing`, the
// connection's declared price and the cost fold. A price with no steps is still the price it was, a step parses and
// round-trips, and the fold's choice of step is strictly-greater on the prompt length. A dated step takes over from its
// first instant, and a modality billed apart is charged only on the tokens the provider reported for it. A request fee,
// a one-hour cache write and a reasoning share each pay their own rate.
import type { GenerationUsage, GenerationUsageLeg, RouteKey, TokenPricing, Wire } from "@orb/contracts/inference";
import {
  costDetailsSchema,
  estimatedCostOf,
  generationUsageLegSchema,
  isNotionalLeg,
  OPENROUTER_PROVIDER_ID,
  projectGenerationUsage,
  ratesFor,
  routeKeySchema,
  tokenPricingSchema,
  unpricedCost,
  WIRE,
} from "@orb/contracts/inference";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { costUsageOf } from "#server/domain/chat/substrate/usage.ts";
import { storedGenerationUsageSchema } from "#server/primitives/inference/index.ts";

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
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: FLAT })).not.toHaveProperty("pricing.tiers");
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
    reasoningTokenProvenance: "unrecorded",
    servedModel: null,
    tokenDetails: null,
    costUsd: 0.01,
    costProvenance: "estimated",
    costDetails: { totalUsd: 0.01, pricing },
  };
}

test("two estimated rows keep the price they share, steps included, and drop it when their steps differ", () => {
  expect(projectGenerationUsage([usageRow(STEPPED), usageRow(structuredClone(STEPPED))])).toMatchObject({ costDetails: { pricing: STEPPED } });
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
const AUDIO_CACHED: TokenPricing = { ...FLAT, inputByModality: { audio: { inputPerMTok: 3, cacheReadPerMTok: 0.3 } } };

test("a stored price with a modality rate or a dated step round-trips, and one the schema cannot read is refused", () => {
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: DATED })).toEqual({ totalUsd: 0.01, pricing: DATED });
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: AUDIO_SPLIT })).toEqual({ totalUsd: 0.01, pricing: AUDIO_SPLIT });
  expect(tokenPricingSchema.safeParse({ ...FLAT, inputByModality: { speech: { inputPerMTok: 3 } } }).success).toBe(false);
  expect(tokenPricingSchema.parse(AUDIO_CACHED)).toEqual(AUDIO_CACHED);
  // A modality rate states input and cache-read rates only: no provider splits a cache write by modality.
  expect(tokenPricingSchema.safeParse({ ...FLAT, inputByModality: { audio: { inputPerMTok: 3, cacheWritePerMTok: 0.3 } } }).success).toBe(false);
  // A sidecar is a recorded cost's breakdown or an unrecorded cost's reason, never both.
  expect(costDetailsSchema.parse({ unpricedReason: "no-price" })).toEqual({ unpricedReason: "no-price" });
  expect(costDetailsSchema.safeParse({ totalUsd: 0.01, unpricedReason: "no-price" }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [{ from: "January 1, 2027", inputPerMTok: 2, outputPerMTok: 8 }] }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [] }).success).toBe(false);
});

test("a dated step is the price from its first instant on, and a step states its own cache rate or none", () => {
  expect(ratesFor(DATED, 10, STEP_AT - 1)).toEqual({ inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1 });
  // The step replaces the whole price: the base's cache rate does not carry into a step that states none.
  expect(ratesFor(DATED, 10, STEP_AT)).toEqual({ inputPerMTok: 2, outputPerMTok: 8 });
});

const UNCACHED = { tokensIn: 1000, tokensOut: 500, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: null, cacheWriteTtl: null } as const;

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

test("a modality-split price records why it has no cost where the turn cannot say which rate it owes", () => {
  const unpriced = (unpricedReason: string): unknown => ({ costUsd: null, costDetails: { unpricedReason }, costProvenance: "unrecorded" });
  // No reported split: the turn may have carried audio.
  expect(estimatedCostOf(AUDIO_SPLIT, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS)).toEqual(unpriced("modality-split-missing"));
  // Audio with a cache read and no cache split: the split does not say which rate the cached tokens owe.
  const cachedAudio = {
    ...UNCACHED,
    cacheReadTokens: 100,
    tokenDetails: {
      input: [
        { modality: "text" as const, tokens: 600 },
        { modality: "audio" as const, tokens: 400 },
      ],
    },
  };
  expect(estimatedCostOf(AUDIO_CACHED, cachedAudio, FROZEN_AT_MS)).toEqual(unpriced("cache-modality-split-missing"));
  // With the cache split, a price that states no audio cache rate cannot price the cached audio.
  const split = { ...cachedAudio, tokenDetails: { ...cachedAudio.tokenDetails, cacheRead: [{ modality: "audio" as const, tokens: 100 }] } };
  expect(estimatedCostOf(AUDIO_SPLIT, split, FROZEN_AT_MS)).toEqual(unpriced("cache-modality-rate-missing"));
  // The control: the price with the audio cache rate prices it. Audio 300 x 3 + 100 x 0.3, text 600 x 1, output 500 x 4.
  const priced = estimatedCostOf(AUDIO_CACHED, split, FROZEN_AT_MS);
  expect(priced.costProvenance).toBe("estimated");
  expect(priced.costUsd).toBeCloseTo(0.003_53, 12);
  // A cache split that claims more cached audio than the turn's audio holds is not a count any price can bill.
  const overlapping = {
    ...split,
    cacheReadTokens: 500,
    tokenDetails: { ...split.tokenDetails, cacheRead: [{ modality: "audio" as const, tokens: 500 }] },
  };
  expect(estimatedCostOf(AUDIO_CACHED, overlapping, FROZEN_AT_MS)).toEqual(unpriced("counts-overlap"));
  // The control: every audio token cached is a count the price bills, all at the audio cache rate.
  const allCached = {
    ...split,
    cacheReadTokens: 400,
    tokenDetails: { ...split.tokenDetails, cacheRead: [{ modality: "audio" as const, tokens: 400 }] },
  };
  expect(estimatedCostOf(AUDIO_CACHED, allCached, FROZEN_AT_MS).costProvenance).toBe("estimated");
  // A cache write the price rates still cannot be split by modality: no provider reports which modality it wrote.
  const written = { ...UNCACHED, cacheWriteTokens: 100, tokenDetails: cachedAudio.tokenDetails };
  const writeRated: TokenPricing = { ...AUDIO_CACHED, cacheWritePerMTok: 1.25 };
  expect(estimatedCostOf(writeRated, written, FROZEN_AT_MS)).toEqual(unpriced("cache-modality-split-missing"));
  // The control: the same price with no cache write is a count it bills.
  expect(estimatedCostOf(writeRated, { ...written, cacheWriteTokens: 0 }, FROZEN_AT_MS).costProvenance).toBe("estimated");
  // A cached turn with no audio in it needs no cache split.
  const cachedText = { ...cachedAudio, tokenDetails: { input: [{ modality: "text" as const, tokens: 1000 }] } };
  expect(estimatedCostOf(AUDIO_SPLIT, cachedText, FROZEN_AT_MS).costProvenance).toBe("estimated");
});

test("two modalities that cannot be priced report the reason of the first one the price states", () => {
  const image = { inputPerMTok: 2, cacheReadPerMTok: 0.2 };
  // No audio cache rate: the cached audio has no rate to pay.
  const audio = { inputPerMTok: 3 };
  const usage = {
    ...UNCACHED,
    cacheReadTokens: 300,
    tokenDetails: {
      input: [
        { modality: "image" as const, tokens: 100 },
        { modality: "audio" as const, tokens: 100 },
      ],
      // More cached image than the turn's image (overlap), and cached audio the price cannot rate.
      cacheRead: [
        { modality: "image" as const, tokens: 200 },
        { modality: "audio" as const, tokens: 100 },
      ],
    },
  };
  const reasonOf = (inputByModality: NonNullable<TokenPricing["inputByModality"]>): unknown =>
    estimatedCostOf({ ...FLAT, inputByModality }, usage, FROZEN_AT_MS).costDetails;

  expect(reasonOf({ audio, image })).toEqual({ unpricedReason: "cache-modality-rate-missing" });
  expect(reasonOf({ image, audio })).toEqual({ unpricedReason: "counts-overlap" });
});

test("every other unpriced estimate states its own reason", () => {
  const reasonOf = (pricing: TokenPricing | undefined, usage: Parameters<typeof estimatedCostOf>[1]): unknown =>
    estimatedCostOf(pricing, usage, FROZEN_AT_MS).costDetails;
  expect(reasonOf(undefined, { ...UNCACHED, tokenDetails: null })).toEqual({ unpricedReason: "no-price" });
  expect(reasonOf(FLAT, { ...UNCACHED, tokensOut: null, tokenDetails: null })).toEqual({ unpricedReason: "count-unknown" });
  expect(reasonOf(FLAT, { ...UNCACHED, cacheReadTokens: 2000, tokenDetails: null })).toEqual({ unpricedReason: "counts-overlap" });
  expect(reasonOf({ inputPerMTok: 1, outputPerMTok: 4 }, { ...UNCACHED, cacheReadTokens: 100, tokenDetails: null })).toEqual({
    unpricedReason: "cache-read-rate-missing",
  });
  expect(reasonOf(FLAT, { ...UNCACHED, cacheWriteTokens: 100, tokenDetails: null })).toEqual({ unpricedReason: "cache-write-rate-missing" });
  expect(reasonOf({ inputPerMTok: Number.MAX_VALUE, outputPerMTok: Number.MAX_VALUE }, { ...UNCACHED, tokenDetails: null })).toEqual({
    unpricedReason: "cost-overflow",
  });
});

/** A route on `wire` with no path or envelope: what a call that named its route stores. */
function routeOn(wire: Wire): RouteKey {
  return routeKeySchema.parse({ provider: OPENROUTER_PROVIDER_ID, wire, api: null, path: null, nativeChat: null, samplerEnvelope: null });
}

/** A leg that ran on a route over `wire`, or, given `{ historic }`, one stored before legs named their route. */
function legOf(
  ran: Wire | { readonly historic: Wire },
  cost: Pick<GenerationUsage, "costUsd" | "costDetails" | "costProvenance"> = PRICED,
): GenerationUsageLeg {
  return generationUsageLegSchema.parse({
    ...usageRow(FLAT),
    ...cost,
    model: "leg-model",
    provider: OPENROUTER_PROVIDER_ID,
    ...(typeof ran === "string" ? { route: routeOn(ran) } : { route: null, wire: ran.historic }),
    observedAt: FROZEN_AT_MS,
    contextWindow: null,
    maxOutputTokens: null,
    modelCalls: null,
    durationApiMs: null,
    ttftMs: null,
    finishReason: null,
    stopReason: null,
    terminalReason: null,
    generationId: null,
  });
}

const PRICED = { costUsd: 0.01, costDetails: { totalUsd: 0.01 }, costProvenance: "measured" } as const;

test("a call's cost is notional on a route that runs as a child process, from its route or a stored leg's historic wire", () => {
  expect(isNotionalLeg(legOf("agent-sdk"))).toBe(true);
  expect(isNotionalLeg(legOf({ historic: WIRE.agentSdk }))).toBe(true);
  // The control: a hosted route and a hosted historic wire are metered.
  expect(isNotionalLeg(legOf("openai-compat"))).toBe(false);
  expect(isNotionalLeg(legOf({ historic: WIRE.openaiCompat }))).toBe(false);
});

test("a turn's cost sums its calls, unless one call has no cost, which gives its reason, or the calls mix cost bases", () => {
  const priced = PRICED;
  expect(projectGenerationUsage([legOf("openai-compat", priced), legOf("openai-compat", priced)])).toMatchObject({
    costUsd: 0.02,
    costProvenance: "measured",
  });
  // One call with no price leaves the sum unknown for that call's own reason.
  const noPrice = unpricedCost("no-price");
  expect(projectGenerationUsage([legOf("openai-compat", priced), legOf("openai-compat", noPrice)]).costDetails).toEqual({ unpricedReason: "no-price" });
  // A subscription's notional cost and a metered charge are not one sum, even when both are priced.
  expect(projectGenerationUsage([legOf("openai-compat", priced), legOf("agent-sdk", priced)]).costDetails).toEqual({ unpricedReason: "mixed-cost-bases" });
});

test("loose stored cost columns with no figure read as unrecorded, for the sidecar's reason or else unstated", () => {
  expect(costUsageOf(null, "unrecorded", null).costDetails).toEqual({ unpricedReason: "unstated" });
  expect(costUsageOf(null, "measured", null).costDetails).toEqual({ unpricedReason: "unstated" });
  expect(costUsageOf(null, "unrecorded", { unpricedReason: "count-unknown" }).costDetails).toEqual({ unpricedReason: "count-unknown" });
  // The control: a figure with a priced provenance keeps its breakdown.
  expect(costUsageOf(0.01, "estimated", { totalUsd: 0.01 })).toEqual({ costUsd: 0.01, costProvenance: "estimated", costDetails: { totalUsd: 0.01 } });
});

test("a stored row written before an unrecorded cost carried its reason reads as unstated", () => {
  const legacy = { ...UNCACHED, reasoningTokens: null, servedModel: null, tokenDetails: null, costUsd: null, costDetails: null, costProvenance: "unrecorded" };
  expect(storedGenerationUsageSchema.parse(legacy)).toMatchObject({ costUsd: null, costDetails: { unpricedReason: "unstated" } });
  // A row that states its reason keeps it.
  expect(storedGenerationUsageSchema.parse({ ...legacy, costDetails: { unpricedReason: "no-price" } })).toMatchObject({
    costDetails: { unpricedReason: "no-price" },
  });
  // An unrecorded row's stray figure was never a cost.
  expect(storedGenerationUsageSchema.parse({ ...legacy, costUsd: 0.01 })).toMatchObject({ costUsd: null, costDetails: { unpricedReason: "unstated" } });
  // A priced provenance with no figure states no cost either.
  expect(storedGenerationUsageSchema.parse({ ...legacy, costProvenance: "measured" })).toMatchObject({
    costProvenance: "unrecorded",
    costDetails: { unpricedReason: "unstated" },
  });
  // The control: a priced row with its figure keeps both.
  expect(storedGenerationUsageSchema.parse({ ...legacy, costUsd: 0.01, costProvenance: "measured" })).toMatchObject({
    costUsd: 0.01,
    costProvenance: "measured",
    costDetails: null,
  });
});

// A night window that runs past midnight on weekdays, and a long-prompt step over it. 2026-12-07 is a Monday.
const NIGHTLY: TokenPricing = {
  ...FLAT,
  windows: [{ startMinute: 22 * 60, endMinute: 2 * 60, days: ["monday", "tuesday"], inputPerMTok: 0.5, outputPerMTok: 2 }],
  tiers: [{ minPromptTokens: 100_000, inputPerMTok: 2, outputPerMTok: 8 }],
};

test("a stored price with a window round-trips, and a window the schema cannot read is refused", () => {
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: NIGHTLY })).toEqual({ totalUsd: 0.01, pricing: NIGHTLY });
  const window = { startMinute: 0, endMinute: 60, inputPerMTok: 1, outputPerMTok: 2 };
  expect(tokenPricingSchema.safeParse({ ...FLAT, windows: [{ ...window, startMinute: 24 * 60 }] }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, windows: [{ ...window, days: ["someday"] }] }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, windows: [] }).success).toBe(false);
});

test("a window that runs past midnight holds on its own days from its start to its end, and a step applies over it", () => {
  expect(ratesFor(NIGHTLY, 10, Date.parse("2026-12-07T21:59:59Z"))).toEqual(FLAT);
  expect(ratesFor(NIGHTLY, 10, Date.parse("2026-12-07T22:00:00Z"))).toEqual({ ...FLAT, inputPerMTok: 0.5, outputPerMTok: 2 });
  // Tuesday 01:59 is inside, by Tuesday's own day; Tuesday 02:00 is past the end.
  expect(ratesFor(NIGHTLY, 10, Date.parse("2026-12-08T01:59:59Z"))).toEqual({ ...FLAT, inputPerMTok: 0.5, outputPerMTok: 2 });
  expect(ratesFor(NIGHTLY, 10, Date.parse("2026-12-08T02:00:00Z"))).toEqual(FLAT);
  // Sunday night is not one of its days.
  expect(ratesFor(NIGHTLY, 10, Date.parse("2026-12-06T23:00:00Z"))).toEqual(FLAT);
  // A prompt past the step pays the step's rates inside the window too, keeping the window's cache rate beneath it.
  expect(ratesFor(NIGHTLY, 100_001, Date.parse("2026-12-07T23:00:00Z"))).toEqual({ ...FLAT, inputPerMTok: 2, outputPerMTok: 8 });
});

test("a window's bounds count minutes as well as hours, and a window whose ends are equal covers the whole day", () => {
  const halfPast: TokenPricing = { ...FLAT, windows: [{ startMinute: 90, endMinute: 150, inputPerMTok: 0.5, outputPerMTok: 2 }] };
  // 01:30 to 02:30 UTC: open from its start minute, shut from its end minute.
  expect(ratesFor(halfPast, 10, Date.parse("2026-12-07T01:29:59Z"))).toEqual(FLAT);
  expect(ratesFor(halfPast, 10, Date.parse("2026-12-07T01:30:00Z"))).toMatchObject({ inputPerMTok: 0.5 });
  expect(ratesFor(halfPast, 10, Date.parse("2026-12-07T02:29:59Z"))).toMatchObject({ inputPerMTok: 0.5 });
  expect(ratesFor(halfPast, 10, Date.parse("2026-12-07T02:30:00Z"))).toEqual(FLAT);
  const allDay: TokenPricing = { ...FLAT, windows: [{ startMinute: 0, endMinute: 0, days: ["saturday"], inputPerMTok: 0.5, outputPerMTok: 2 }] };
  // 2026-12-12 is a Saturday: open at its first minute and its last; the control is the Friday before.
  expect(ratesFor(allDay, 10, Date.parse("2026-12-12T00:00:00Z"))).toMatchObject({ inputPerMTok: 0.5 });
  expect(ratesFor(allDay, 10, Date.parse("2026-12-12T23:59:59Z"))).toMatchObject({ inputPerMTok: 0.5 });
  expect(ratesFor(allDay, 10, Date.parse("2026-12-11T12:00:00Z"))).toEqual(FLAT);
});

test("an estimate on a windowed price uses the rates in force when the turn ran", () => {
  // 1,000 x 1 + 500 x 4 = 3,000 micro-dollars outside; 1,000 x 0.5 + 500 x 2 = 1,500 inside.
  expect(estimatedCostOf(NIGHTLY, { ...UNCACHED, tokenDetails: null }, Date.parse("2026-12-07T12:00:00Z")).costUsd).toBeCloseTo(0.003, 12);
  expect(estimatedCostOf(NIGHTLY, { ...UNCACHED, tokenDetails: null }, Date.parse("2026-12-07T23:00:00Z")).costUsd).toBeCloseTo(0.0015, 12);
});

test("an estimate on a dated price uses the price in force when the turn ran", () => {
  expect(estimatedCostOf(DATED, { ...UNCACHED, tokenDetails: null }, STEP_AT - 1).costUsd).toBeCloseTo(0.003, 12);
  expect(estimatedCostOf(DATED, { ...UNCACHED, tokenDetails: null }, STEP_AT).costUsd).toBeCloseTo(0.006, 12);
});

test("two estimated rows on different dated steps or modality rates share no price", () => {
  const later: TokenPricing = { ...FLAT, datedSteps: [{ from: "2027-02-01", inputPerMTok: 2, outputPerMTok: 8 }] };
  expect(projectGenerationUsage([usageRow(DATED), usageRow(later)]).costDetails).not.toHaveProperty("pricing");
  expect(projectGenerationUsage([usageRow(DATED), usageRow(structuredClone(DATED))])).toMatchObject({ costDetails: { pricing: DATED } });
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

const FEE: TokenPricing = { ...FLAT, perRequestUsd: 0.002 };

test("a per-request fee is added once to the call's token cost", () => {
  // 1,000 x 1 + 500 x 4 = 3,000 micro-dollars of tokens, and the $0.002 fee beside them.
  const charged = estimatedCostOf(FEE, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS);
  expect(charged).toMatchObject({ costProvenance: "estimated", costDetails: { promptUsd: 0.001, completionUsd: 0.002, pricing: FEE } });
  expect(charged.costUsd).toBeCloseTo(0.005, 12);
  expect(charged.costDetails).toMatchObject({ totalUsd: charged.costUsd });
  // The control: the same price with no fee is the token cost alone.
  expect(estimatedCostOf(FLAT, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS).costUsd).toBeCloseTo(0.003, 12);
});

const WRITE_RATED: TokenPricing = { inputPerMTok: 5, outputPerMTok: 25, cacheWritePerMTok: 6.25, cacheWrite1hPerMTok: 10 };
const WRITTEN = { ...UNCACHED, tokensIn: 2000, tokensOut: 0, cacheWriteTokens: 1000, tokenDetails: null } as const;

test("a cache write sent with one-hour retention pays the one-hour write rate, and any other write the default rate", () => {
  // 1,000 uncached x 5 + 1,000 written x 10.
  expect(estimatedCostOf(WRITE_RATED, { ...WRITTEN, cacheWriteTtl: "1h" }, FROZEN_AT_MS).costUsd).toBeCloseTo(0.015, 12);
  // The control: a five-minute write and a write sent with no retention pay 6.25.
  expect(estimatedCostOf(WRITE_RATED, { ...WRITTEN, cacheWriteTtl: "5m" }, FROZEN_AT_MS).costUsd).toBeCloseTo(0.011_25, 12);
  expect(estimatedCostOf(WRITE_RATED, WRITTEN, FROZEN_AT_MS).costUsd).toBeCloseTo(0.011_25, 12);
  // A price with no one-hour rate cannot say what a one-hour write costs; the default rate would under-report it.
  const { cacheWrite1hPerMTok: _oneHour, ...defaultWritesOnly } = WRITE_RATED;
  expect(estimatedCostOf(defaultWritesOnly, { ...WRITTEN, cacheWriteTtl: "1h" }, FROZEN_AT_MS).costDetails).toEqual({
    unpricedReason: "cache-write-1h-rate-missing",
  });
  // The control: the same price still prices a five-minute write, and a one-hour turn that wrote nothing.
  expect(estimatedCostOf(defaultWritesOnly, { ...WRITTEN, cacheWriteTtl: "5m" }, FROZEN_AT_MS).costUsd).toBeCloseTo(0.011_25, 12);
  expect(estimatedCostOf(defaultWritesOnly, { ...UNCACHED, cacheWriteTtl: "1h", tokenDetails: null }, FROZEN_AT_MS).costProvenance).toBe("estimated");
});

const REASONING_RATED: TokenPricing = { inputPerMTok: 2, outputPerMTok: 8, reasoningPerMTok: 3 };

test("the reasoning share of the output pays the reasoning rate where the price bills it apart", () => {
  // 1,000 x 2 + 100 visible x 8 + 400 reasoning x 3 = 4,000 micro-dollars.
  const priced = estimatedCostOf(REASONING_RATED, { ...UNCACHED, reasoningTokens: 400, tokenDetails: null }, FROZEN_AT_MS);
  expect(priced.costUsd).toBeCloseTo(0.004, 12);
  expect(priced.costDetails).toMatchObject({ completionUsd: expect.closeTo(0.002, 12) });
  // An unknown reasoning count cannot say which rate the output owes, and a count past the output is no count.
  expect(estimatedCostOf(REASONING_RATED, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS).costDetails).toEqual({ unpricedReason: "count-unknown" });
  expect(estimatedCostOf(REASONING_RATED, { ...UNCACHED, reasoningTokens: 600, tokenDetails: null }, FROZEN_AT_MS).costDetails).toEqual({
    unpricedReason: "counts-overlap",
  });
  // The control: a reasoning rate equal to the output rate bills no split, so it needs no count.
  const same: TokenPricing = { ...REASONING_RATED, reasoningPerMTok: 8 };
  expect(estimatedCostOf(same, { ...UNCACHED, tokenDetails: null }, FROZEN_AT_MS).costUsd).toBeCloseTo(0.006, 12);
});

test.each([
  // 1,000 cache reads x 0.1 + 500 x 4 = 2,100 micro-dollars.
  { why: "a prompt read wholly from the cache", pricing: FLAT, usage: { ...UNCACHED, cacheReadTokens: 1000, tokenDetails: null }, usd: 0.0021 },
  // 1,000 audio x 3 + 500 x 4 = 5,000 micro-dollars.
  {
    why: "a prompt whose every uncached token is a modality billed apart",
    pricing: AUDIO_SPLIT,
    usage: { ...UNCACHED, tokenDetails: { input: [{ modality: "audio", tokens: 1000 }] } },
    usd: 0.005,
  },
  // 1,000 x 2 + 500 reasoning x 3 = 3,500 micro-dollars.
  { why: "an output that is all reasoning", pricing: REASONING_RATED, usage: { ...UNCACHED, reasoningTokens: 500, tokenDetails: null }, usd: 0.0035 },
] satisfies readonly { why: string; pricing: TokenPricing; usage: Parameters<typeof estimatedCostOf>[1]; usd: number }[])(
  "a count that exactly fills its share is priced, never refused as overlapping: $why",
  ({ pricing, usage, usd }) => {
    const priced = estimatedCostOf(pricing, usage, FROZEN_AT_MS);
    expect(priced.costProvenance).toBe("estimated");
    expect(priced.costUsd).toBeCloseTo(usd, 12);
  },
);

test.each([
  {
    why: "cache reads and writes past the prompt",
    pricing: { ...FLAT, cacheWritePerMTok: 1.25 },
    usage: { ...UNCACHED, cacheReadTokens: 800, cacheWriteTokens: 300, tokenDetails: null },
  },
  {
    why: "a modality billed apart counted past the prompt's uncached tokens",
    pricing: AUDIO_SPLIT,
    usage: { ...UNCACHED, tokenDetails: { input: [{ modality: "audio", tokens: 1100 }] } },
  },
] satisfies readonly { why: string; pricing: TokenPricing; usage: Parameters<typeof estimatedCostOf>[1] }[])(
  "counts that claim more than the prompt holds are refused as overlapping: $why",
  ({ pricing, usage }) => {
    expect(estimatedCostOf(pricing, usage, FROZEN_AT_MS)).toEqual({
      costUsd: null,
      costDetails: { unpricedReason: "counts-overlap" },
      costProvenance: "unrecorded",
    });
  },
);

test("a stored price with a fee, a one-hour write rate and a reasoning rate round-trips, and a step keeps the base's", () => {
  const full: TokenPricing = {
    ...FLAT,
    cacheWritePerMTok: 1.25,
    cacheWrite1hPerMTok: 2,
    reasoningPerMTok: 3,
    perRequestUsd: 0.01,
    tiers: [{ minPromptTokens: 100, inputPerMTok: 2, outputPerMTok: 8, cacheWrite1hPerMTok: 4 }],
  };
  expect(costDetailsSchema.parse({ totalUsd: 0.01, pricing: full })).toEqual({ totalUsd: 0.01, pricing: full });
  expect(ratesFor(full, 101, FROZEN_AT_MS)).toEqual({
    inputPerMTok: 2,
    outputPerMTok: 8,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    cacheWrite1hPerMTok: 4,
    reasoningPerMTok: 3,
    perRequestUsd: 0.01,
  });
  // A fee is a price, never a negative one.
  expect(tokenPricingSchema.safeParse({ ...FLAT, perRequestUsd: -1 }).success).toBe(false);
});

test("a fast turn on a price with no fast rates is unpriced with its reason, never charged the standard rate", () => {
  const fastTurn = { ...UNCACHED, tokenDetails: null, fast: true };
  expect(estimatedCostOf(FLAT, fastTurn, FROZEN_AT_MS)).toEqual(unpricedCost("fast-rate-missing"));
  // Control: the same price prices a standard turn, and a price with fast rates prices the fast one at them.
  // 1,000 x 1 + 500 x 4, then 1,000 x 2 + 500 x 8.
  expect(estimatedCostOf(FLAT, { ...fastTurn, fast: false }, FROZEN_AT_MS).costUsd).toBeCloseTo(3000 / 1e6, 12);
  expect(estimatedCostOf({ ...FLAT, fast: { inputPerMTok: 2, outputPerMTok: 8 } }, fastTurn, FROZEN_AT_MS).costUsd).toBeCloseTo(6000 / 1e6, 12);
});

// The step order `priceStepSchema` states (`packages/contracts/src/inference/pricing.ts`): fast mode and a region are the
// base price's own, and apply over the step in force.
test("fast mode and a region apply over the dated step in force, which cannot state either", () => {
  const priced: TokenPricing = { ...DATED, fast: { inputPerMTok: 3, outputPerMTok: 10 }, regionMultipliers: { us: 1.1 } };
  const turn = { ...UNCACHED, tokenDetails: null };
  // 1,000 x 3 + 500 x 10 fast, before the step and after it: fast's own rates replace the step's.
  expect(estimatedCostOf(priced, { ...turn, fast: true }, STEP_AT - 1).costUsd).toBeCloseTo(0.008, 12);
  expect(estimatedCostOf(priced, { ...turn, fast: true }, STEP_AT).costUsd).toBeCloseTo(0.008, 12);
  // The region scales what applies: (1,000 x 2 + 500 x 8) x 1.1 on the step, and 8,000 x 1.1 fast.
  expect(estimatedCostOf(priced, { ...turn, region: "us" }, STEP_AT).costUsd).toBeCloseTo(0.0066, 12);
  expect(estimatedCostOf(priced, { ...turn, fast: true, region: "us" }, STEP_AT).costUsd).toBeCloseTo(0.0088, 12);
  // A region the price does not name pays the plain step rates.
  expect(estimatedCostOf(priced, { ...turn, region: "eu" }, STEP_AT).costUsd).toBeCloseTo(0.006, 12);
  // A step states neither: the schema refuses both.
  const step = { from: STEP_FROM, inputPerMTok: 2, outputPerMTok: 8 };
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [{ ...step, fast: { inputPerMTok: 3, outputPerMTok: 10 } }] }).success).toBe(false);
  expect(tokenPricingSchema.safeParse({ ...FLAT, datedSteps: [{ ...step, regionMultipliers: { us: 1.1 } }] }).success).toBe(false);
});

test("a turn's reasoning count is an estimate when any call's is, unknown when any call's is, and a stored row without the mark reads unrecorded", () => {
  const counted = (reasoningTokens: number | null, reasoningTokenProvenance: GenerationUsage["reasoningTokenProvenance"]): GenerationUsage => ({
    ...usageRow(FLAT),
    reasoningTokens,
    reasoningTokenProvenance,
  });
  expect(projectGenerationUsage([counted(3, "measured"), counted(4, "measured")])).toMatchObject({ reasoningTokens: 7, reasoningTokenProvenance: "measured" });
  expect(projectGenerationUsage([counted(3, "measured"), counted(4, "estimated")])).toMatchObject({
    reasoningTokens: 7,
    reasoningTokenProvenance: "estimated",
  });
  // One call with no count leaves the sum unknown, and an unknown sum names no source.
  expect(projectGenerationUsage([counted(3, "estimated"), counted(null, "unrecorded")])).toMatchObject({
    reasoningTokens: null,
    reasoningTokenProvenance: "unrecorded",
  });
  const { reasoningTokenProvenance: _unmarked, ...stored } = usageRow(FLAT);
  expect(storedGenerationUsageSchema.parse({ ...stored, reasoningTokens: 5 })).toMatchObject({ reasoningTokens: 5, reasoningTokenProvenance: "unrecorded" });
});
