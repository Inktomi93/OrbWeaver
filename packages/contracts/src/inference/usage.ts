// `ChatUsage` — the NORMALIZED per-turn accounting core every wire reduces to (§5.3c). What a wire cannot
// normalize (Anthropic's 5m/1h cache-creation split, the SDK's warm-spare flag, OpenRouter's BYOK bit) is
// provider-opaque provenance under `providerMetadata[<providerId>]`, never a shared column with a
// per-wire meaning. Three fields have NO wire source and are filled by the caller: `contextWindow` from the
// resolved capability, `maxOutputTokens` from the funnel's cap, `costUsd`/`costDetails` from the
// transport's `extractMetadata` or the `estimated` arm.
//
// `costProvenance` REUSES `TOKEN_PROVENANCES` (never a second tuple beside `measured`): `measured` = the
// wire reported a cost; `estimated` = catalog/declared pricing × tokens, AND a subscription's SDK-computed
// notional price (no invoice exists — a rollup must not sum it with a metered figure); `unrecorded` = neither.
// `CostUsage` is a union on it: a recorded cost carries its figure and breakdown, an unrecorded one no figure and its
// `unpricedReason` in `costDetails`, so a reader cannot take one for the other.
//
// `costDetails` is ALSO the read-seam parser for `message_variants.cost_details` (a PARSED JSON sidecar, §5.3c
// class 3 — `costDetailsSchema` is its one parser, a malformed blob degrades at the reader, never a cast).
// The per-phase split is OPTIONAL by design: only a wire that REPORTS one (OpenRouter's
// `usage.raw.cost_details.upstream_inference_{prompt,completions}_cost`, measured) or the
// `estimated` arm (per-MTok pricing × tokens) can state it; Anthropic reports a total only. A required split
// would force a fabricated `0` — or an estimate laundered into a `measured` record — which is the exact class
// the provenance column exists to prevent. On a BYOK OpenRouter turn `totalUsd = gatewayUsd (OR's fee, its
// `cost`) + upstreamUsd (the provider's charge)`; on a passthrough turn `totalUsd` is OR's `cost` and the two
// are absent.

import { everyMember } from "@orb/kit/guards";
import type { Branded, ModelId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { z } from "zod";
import type { TokenProvenance } from "../chat/token-provenance.ts";
import { tokenProvenanceSchema } from "../chat/token-provenance.ts";
import { normalizedFinishReasonSchema } from "./finish-reasons.ts";
import { modalitySchema } from "./modalities.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { Wire } from "./wires.ts";
import { wireSchema } from "./wires.ts";

/** Prices are stated per million tokens. */
export const TOKENS_PER_MTOK = 1_000_000;

const usd = z.number().nonnegative();

/** The provider's own billing handle for one generation, never an Orbweaver identity. */
export type ProviderGenerationId = Branded<"ProviderGenerationId">;
export const providerGenerationIdSchema = brandedId("ProviderGenerationId");

const RESPONSE_CACHE_STATUSES = ["hit", "miss"] as const;
export const responseCacheSchema = z.strictObject({
  status: z.enum(RESPONSE_CACHE_STATUSES),
  ageSeconds: z.int().nonnegative().nullable(),
  ttlSeconds: z.int().nonnegative().nullable(),
  sourceGenerationId: providerGenerationIdSchema.nullable(),
});
export type ResponseCache = z.infer<typeof responseCacheSchema>;

/** The rates one input modality is charged at apart from the base rates; a modality the price does not name pays the
 *  base rates. A cache read of the modality pays its own cache rate, so a price that bills a modality apart needs one
 *  before a cached turn carrying that modality can be priced. */
const modalityRateSchema = z.strictObject({ inputPerMTok: usd, cacheReadPerMTok: usd.optional() });
type ModalityRate = z.infer<typeof modalityRateSchema>;

const priceRates = {
  inputPerMTok: usd,
  outputPerMTok: usd,
  cacheReadPerMTok: usd.optional(),
  cacheWritePerMTok: usd.optional(),
  inputByModality: z.partialRecord(modalitySchema, modalityRateSchema).optional(),
};

/** The rates a request longer than `minPromptTokens` is charged at, for the whole request. A vendor states the
 *  threshold as a prompt length strictly above it, counting every input token, cache reads and writes included. */
const pricingTierSchema = z.strictObject({ minPromptTokens: z.int().positive(), ...priceRates });
type PricingTier = z.infer<typeof pricingTierSchema>;
const pricingTiersSchema = z.array(pricingTierSchema).min(1);

/** A price in force from `from` on, a calendar date read as UTC midnight: the whole price, prompt tiers included, so
 *  a step never inherits a rate from the price it replaces. */
const priceStepSchema = z.strictObject({ from: z.iso.date(), ...priceRates, tiers: pricingTiersSchema.optional() });
type PriceStep = z.infer<typeof priceStepSchema>;

/** One route's price. `tiers` are the prompt-length steps a vendor charges more at; a price with none is flat. `datedSteps`
 *  are the prices a vendor has announced from a date on; before the first one the base price holds.
 *  The same schema is the stored parser for `message_variants.cost_details.pricing` and the connection's declared leaf. */
export const tokenPricingSchema = z.strictObject({
  ...priceRates,
  tiers: pricingTiersSchema.optional(),
  datedSteps: z.array(priceStepSchema).min(1).optional(),
});
export type TokenPricing = z.infer<typeof tokenPricingSchema>;

/** The rates one request is charged at. */
export type PriceRates = Pick<TokenPricing, "inputPerMTok" | "outputPerMTok" | "cacheReadPerMTok" | "cacheWritePerMTok" | "inputByModality">;

/** The price in force at `at` (epoch ms): the step with the latest `from` not after it (a later step wins a tie), or
 *  the base price before every step. */
function priceInForce(pricing: TokenPricing, at: number): Omit<TokenPricing, "datedSteps"> {
  let applied: PriceStep | undefined;
  for (const step of pricing.datedSteps ?? []) {
    const from = Date.parse(step.from);
    if (from <= at && (applied === undefined || from >= Date.parse(applied.from))) {
      applied = step;
    }
  }
  if (applied === undefined) {
    const { datedSteps: _datedSteps, ...base } = pricing;
    return base;
  }
  const { from: _from, ...price } = applied;
  return price;
}

/** The rates a request of `promptTokens` input tokens pays at `at` (epoch ms): the price in force then, and within it the
 *  base rates or the tier with the highest threshold the prompt is strictly longer than (a later tier wins a tie). A
 *  tier that states no cache or modality rate keeps the base's. */
export function ratesFor(pricing: TokenPricing, promptTokens: number, at: number): PriceRates {
  const price = priceInForce(pricing, at);
  let applied: PricingTier | undefined;
  for (const tier of price.tiers ?? []) {
    if (promptTokens > tier.minPromptTokens && (applied === undefined || tier.minPromptTokens >= applied.minPromptTokens)) {
      applied = tier;
    }
  }
  const cacheRead = applied?.cacheReadPerMTok ?? price.cacheReadPerMTok;
  const cacheWrite = applied?.cacheWritePerMTok ?? price.cacheWritePerMTok;
  const byModality = applied?.inputByModality ?? price.inputByModality;
  return {
    inputPerMTok: applied?.inputPerMTok ?? price.inputPerMTok,
    outputPerMTok: applied?.outputPerMTok ?? price.outputPerMTok,
    ...(cacheRead === undefined ? {} : { cacheReadPerMTok: cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWritePerMTok: cacheWrite }),
    ...(byModality === undefined ? {} : { inputByModality: byModality }),
  };
}

/** Why a call's cost went unrecorded. */
const UNPRICED_REASONS = [
  // The route has no price, and no provider reported a charge.
  "no-price",
  // A token count the price needs is unknown.
  "count-unknown",
  // The provider's counts contradict each other: cache counts past the prompt, or a modality split past its side.
  "counts-overlap",
  "cache-read-rate-missing",
  "cache-write-rate-missing",
  // The price bills a modality apart and the provider did not split the prompt by modality.
  "modality-split-missing",
  // The price bills a modality apart and the provider did not split the cache reads (or writes) by modality.
  "cache-modality-split-missing",
  // A cached modality billed apart has no cache-read rate.
  "cache-modality-rate-missing",
  // The price is large enough that the sum is not a finite number.
  "cost-overflow",
  // A subscription's notional calls and metered calls cannot be summed into one cost.
  "mixed-cost-bases",
  // One call of a turn that made several has no cost, so the turn's sum would understate it.
  "call-unpriced",
  // The price covers text and the call carried, or made, other media.
  "media-unpriced",
  // The agent runtime reported no cost for the turn.
  "sdk-unreported",
  // Written before an unrecorded cost carried its reason.
  "unstated",
] as const;
export type UnpricedReason = (typeof UNPRICED_REASONS)[number];
export const unpricedReasonSchema = z.enum(UNPRICED_REASONS);

/** What an estimate prices: the counts, and the provider's modality splits for a price that bills a modality apart. */
export type PricedUsage = Pick<TokenUsage, "tokensIn" | "tokensOut" | "cacheReadTokens" | "cacheWriteTokens"> & {
  readonly tokenDetails: TokenDetails | null;
};

type PromptPrice = { readonly usd: number } | { readonly unpriced: UnpricedReason };

function modalityTokens(entries: readonly { readonly modality: string; readonly tokens: number }[], modality: string): number {
  return entries.filter((entry) => entry.modality === modality).reduce((sum, entry) => sum + entry.tokens, 0);
}

interface RatedShare {
  readonly uncached: number;
  readonly cached: number;
  readonly dollars: number;
}

type CachedPromptUsage = PricedUsage & Readonly<Record<"cacheReadTokens" | "cacheWriteTokens", number>>;

// One rated modality's share of the prompt. A provider's input split counts the modality's cached tokens with the rest, so
// its cache split says how many of them pay the modality's cache rate.
function modalityShareOf(usage: CachedPromptUsage, tokens: number, modality: string, rate: ModalityRate): RatedShare | UnpricedReason {
  const cachedSplit = usage.tokenDetails?.cacheRead;
  // No provider splits a cache write by modality, and a cached turn needs the read split to price the modality.
  if (usage.cacheWriteTokens > 0 || (usage.cacheReadTokens > 0 && cachedSplit === undefined)) {
    return "cache-modality-split-missing";
  }
  const read = cachedSplit === undefined ? 0 : modalityTokens(cachedSplit, modality);
  if (read > tokens) {
    return "counts-overlap";
  }
  if (read > 0 && rate.cacheReadPerMTok === undefined) {
    return "cache-modality-rate-missing";
  }
  return { uncached: tokens - read, cached: read, dollars: (tokens - read) * rate.inputPerMTok + read * (rate.cacheReadPerMTok ?? 0) };
}

// The prompt tokens of the modalities the price bills apart, and their dollars.
function ratedShareOf(usage: CachedPromptUsage, rates: PriceRates): RatedShare | UnpricedReason {
  const reported = usage.tokenDetails?.input;
  if (reported === undefined) {
    return "modality-split-missing";
  }
  let total: RatedShare = { uncached: 0, cached: 0, dollars: 0 };
  for (const [modality, rate] of Object.entries(rates.inputByModality ?? {})) {
    const tokens = modalityTokens(reported, modality);
    if (tokens === 0) {
      continue;
    }
    const share = modalityShareOf(usage, tokens, modality, rate);
    if (typeof share === "string") {
      return share;
    }
    total = { uncached: total.uncached + share.uncached, cached: total.cached + share.cached, dollars: total.dollars + share.dollars };
  }
  return total;
}

// The prompt's dollars at the applied rates, or why the counts cannot establish a complete price.
function promptPriceOf(usage: PricedUsage & Readonly<Record<"tokensIn" | "cacheReadTokens" | "cacheWriteTokens", number>>, rates: PriceRates): PromptPrice {
  const uncached = usage.tokensIn - usage.cacheReadTokens - usage.cacheWriteTokens;
  if (uncached < 0) {
    return { unpriced: "counts-overlap" };
  }
  if (usage.cacheWriteTokens > 0 && rates.cacheWritePerMTok === undefined) {
    return { unpriced: "cache-write-rate-missing" };
  }
  const rated =
    rates.inputByModality === undefined || Object.keys(rates.inputByModality).length === 0
      ? { uncached: 0, cached: 0, dollars: 0 }
      : ratedShareOf(usage, rates);
  if (typeof rated === "string") {
    return { unpriced: rated };
  }
  if (rated.uncached > uncached || rated.cached > usage.cacheReadTokens) {
    return { unpriced: "counts-overlap" };
  }
  // Only the cache reads no modality rate took pay the base cache rate.
  const baseCached = usage.cacheReadTokens - rated.cached;
  if (baseCached > 0 && rates.cacheReadPerMTok === undefined) {
    return { unpriced: "cache-read-rate-missing" };
  }
  const baseUsd = (uncached - rated.uncached) * rates.inputPerMTok + baseCached * (rates.cacheReadPerMTok ?? 0);
  return { usd: (baseUsd + rated.dollars + usage.cacheWriteTokens * (rates.cacheWritePerMTok ?? 0)) / TOKENS_PER_MTOK };
}

/** A cost no provider reported and no price could establish, with the reason. */
export function unpricedCost(unpricedReason: UnpricedReason): UnpricedCostUsage {
  return { costUsd: null, costDetails: { unpricedReason }, costProvenance: UNRECORDED_COST_PROVENANCE };
}

/** A cost from loose stored columns: a figure with a priced provenance keeps its breakdown; anything else is unrecorded,
 *  for the reason its sidecar gives or, written before reasons were kept, `unstated`. */
export function costUsageOf(costUsd: number | null, costProvenance: TokenProvenance, costDetails: CostDetails | null): CostUsage {
  if (costUsd === null || costProvenance === UNRECORDED_COST_PROVENANCE) {
    return unpricedCost(unpricedReasonOf(costDetails) ?? "unstated");
  }
  return { costUsd, costProvenance, costDetails: costDetails !== null && "unpricedReason" in costDetails ? null : costDetails };
}

/**
 * The estimated cost of `usage` at a route's configured `pricing`, at the price in force at `at` (epoch ms). It is an
 * estimate whatever the counts' own provenance, since no provider stated the charge, and unrecorded with its reason when a
 * count is unknown, no price applies, or the counts cannot establish a complete price: a partial sum is never presented
 * as the cost.
 */
export function estimatedCostOf(pricing: TokenPricing | undefined, usage: PricedUsage, at: number): CostUsage {
  const { tokensIn, tokensOut, cacheReadTokens, cacheWriteTokens } = usage;
  if (pricing === undefined) {
    return unpricedCost("no-price");
  }
  if (tokensIn === null || tokensOut === null || cacheReadTokens === null || cacheWriteTokens === null) {
    return unpricedCost("count-unknown");
  }
  // The whole request is charged at the tier its prompt fell in; the prompt counts every input token, cache reads
  // and writes included.
  const rates = ratesFor(pricing, tokensIn, at);
  const prompt = promptPriceOf({ ...usage, tokensIn, cacheReadTokens, cacheWriteTokens }, rates);
  if ("unpriced" in prompt) {
    return unpricedCost(prompt.unpriced);
  }
  const promptUsd = prompt.usd;
  const completionUsd = (tokensOut / TOKENS_PER_MTOK) * rates.outputPerMTok;
  // A declared or listed price can be large enough to overflow; an infinite cost is no estimate.
  if (!Number.isFinite(promptUsd + completionUsd)) {
    return unpricedCost("cost-overflow");
  }
  const totalUsd = promptUsd + completionUsd;
  return { costUsd: totalUsd, costDetails: { totalUsd, promptUsd, completionUsd, pricing }, costProvenance: "estimated" };
}

/** Per-phase / per-party upstream cost breakdown of a recorded cost. */
const pricedCostDetailsSchema = z.strictObject({
  totalUsd: usd.optional(),
  /** The inference split, when a wire reports one or the estimated arm derives one. */
  promptUsd: usd.optional(),
  completionUsd: usd.optional(),
  /** BYOK only: what the upstream provider charged and what the gateway charged on top. */
  upstreamUsd: usd.optional(),
  gatewayUsd: usd.optional(),
  /** Applied configured rates for an estimate, not a provider invoice or automatic price lookup. */
  pricing: tokenPricingSchema.optional(),
});
export type PricedCostDetails = z.infer<typeof pricedCostDetailsSchema>;

/** Why an unrecorded cost has no figure. */
const unpricedCostDetailsSchema = z.strictObject({ unpricedReason: unpricedReasonSchema });

/** The ONE parser for a stored `cost_details` sidecar: a recorded cost's breakdown or an unrecorded cost's reason. */
export const costDetailsSchema = z.union([unpricedCostDetailsSchema, pricedCostDetailsSchema]);
export type CostDetails = z.infer<typeof costDetailsSchema>;

/** The reason a stored sidecar gives for an unrecorded cost, or null when it holds a recorded cost's breakdown or nothing. */
export function unpricedReasonOf(details: CostDetails | null): UnpricedReason | null {
  return details !== null && "unpricedReason" in details ? details.unpricedReason : null;
}

const UNRECORDED_COST_PROVENANCE = "unrecorded" satisfies TokenProvenance;
// A provenance added to the tuple must be placed on one cost arm or the other before this compiles.
const PRICED_COST_PROVENANCES = everyMember<Exclude<TokenProvenance, typeof UNRECORDED_COST_PROVENANCE>>()(["measured", "estimated"]);

const pricedCostShape = {
  costUsd: usd,
  costDetails: pricedCostDetailsSchema.nullable(),
  costProvenance: z.enum(PRICED_COST_PROVENANCES),
};
const unpricedCostShape = {
  costUsd: z.null(),
  costDetails: unpricedCostDetailsSchema,
  costProvenance: z.literal(UNRECORDED_COST_PROVENANCE),
};

/** A cost and where it came from: a recorded figure with its breakdown, or no figure and the reason. */
export const costUsageSchema = z.discriminatedUnion("costProvenance", [z.strictObject(pricedCostShape), z.strictObject(unpricedCostShape)]);
export type CostUsage = Readonly<z.infer<typeof costUsageSchema>>;
export type UnpricedCostUsage = Extract<CostUsage, { readonly costProvenance: typeof UNRECORDED_COST_PROVENANCE }>;

// Rows and files written before an unrecorded cost carried its reason read as `unstated`; such a row's cost figure, if
// any, was never trusted, so it reads as none. A priced provenance with no figure states nothing either, and reads the same.
function withStatedReason(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("costProvenance" in value)) {
    return value;
  }
  const figureless = !("costUsd" in value) || value.costUsd === null;
  if (value.costProvenance !== UNRECORDED_COST_PROVENANCE && !figureless) {
    return value;
  }
  const details = "costDetails" in value ? value.costDetails : null;
  const stated = typeof details === "object" && details !== null && "unpricedReason" in details;
  return { ...value, costUsd: null, costProvenance: UNRECORDED_COST_PROVENANCE, costDetails: stated ? details : { unpricedReason: "unstated" } };
}

type CostArms<Shape extends z.ZodRawShape, Mode extends z.core.$ZodObjectConfig> = z.ZodDiscriminatedUnion<
  [z.ZodObject<z.util.Writeable<Shape & typeof pricedCostShape>, Mode>, z.ZodObject<z.util.Writeable<Shape & typeof unpricedCostShape>, Mode>],
  "costProvenance"
>;

// The two cost arms over one shape, strict for what this process writes and stripping for what it stored or was handed.
function withCost<Shape extends z.ZodRawShape>(shape: Shape): CostArms<Shape, z.core.$strict> {
  return z.discriminatedUnion("costProvenance", [z.strictObject({ ...shape, ...pricedCostShape }), z.strictObject({ ...shape, ...unpricedCostShape })]);
}
function storedWithCost<Shape extends z.ZodRawShape>(shape: Shape): z.ZodPreprocess<CostArms<Shape, z.core.$strip>> {
  return z.preprocess(
    withStatedReason,
    z.discriminatedUnion("costProvenance", [z.object({ ...shape, ...pricedCostShape }).strip(), z.object({ ...shape, ...unpricedCostShape }).strip()]),
  );
}

const tokenUsageSchema = z.strictObject({
  tokensIn: z.int().nonnegative().nullable(),
  tokensOut: z.int().nonnegative().nullable(),
  cacheReadTokens: z.int().nonnegative().nullable(),
  /** Billable cache-creation count, which may overlap cached reads; not physical writes or storage fees. */
  cacheWriteTokens: z.int().nonnegative().nullable(),
  reasoningTokens: z.int().nonnegative().nullable(),
});
export type TokenUsage = Readonly<z.infer<typeof tokenUsageSchema>>;

/** One modality's share of a side of a call's tokens, as the provider reported it. */
export const modalityTokensSchema = z.strictObject({ modality: modalitySchema, tokens: z.int().nonnegative() });

/** Provider-reported modality subsets. Lists may be partial; never derive totals from their sum. */
export const tokenDetailsSchema = z.strictObject({
  input: z.array(modalityTokensSchema).optional(),
  output: z.array(modalityTokensSchema).optional(),
  /** The cache reads' modalities, a subset of `input`'s counts. */
  cacheRead: z.array(modalityTokensSchema).optional(),
});
export type TokenDetails = z.infer<typeof tokenDetailsSchema>;

const generationUsageShape = {
  ...tokenUsageSchema.shape,
  responseCache: responseCacheSchema.optional(),
  servedModel: z.string().min(1).nullable(),
  tokenDetails: tokenDetailsSchema.nullable(),
};
export const generationUsageSchema = withCost(generationUsageShape);
export type GenerationUsage = z.infer<typeof generationUsageSchema>;
/** An image call's usage. A token price cannot price image output, so its cost is the wire's figure or none, never an
 *  estimate; a route that learns to estimate one widens this type, and every live image writer then fails `tsc`. A restored
 *  file may still state one, which the stored row carries and the stats count as estimated. */
export type ImageGenerationUsage = GenerationUsage & { readonly costProvenance: Exclude<TokenProvenance, "estimated"> };

/** Database rows include private identity columns; project the normalized fields without widening wire output. */
export const storedGenerationUsageSchema = storedWithCost(generationUsageShape) satisfies z.ZodType<GenerationUsage>;

/** One completed SDK observation. numTurns/modelCalls is reported SDK cardinality, not inferred HTTP calls.
 * Private funding/connection context belongs to the retained chat observation, never this copied provenance. */
const generationUsageLegShape = {
  ...generationUsageShape,
  /** `estimated` on a call a stop cut short, which no provider reported; a leg stored before the field read `measured`. */
  tokenProvenance: tokenProvenanceSchema.default("measured"),
  model: brandedId("ModelId"),
  provider: providerIdSchema,
  wire: wireSchema,
  observedAt: z.int().nonnegative(),
  contextWindow: z.int().nonnegative().nullable(),
  maxOutputTokens: z.int().nonnegative().nullable(),
  modelCalls: z.int().nonnegative().nullable(),
  durationApiMs: z.number().nonnegative().nullable(),
  ttftMs: z.number().nonnegative().nullable(),
  finishReason: normalizedFinishReasonSchema.nullable(),
  stopReason: z.string().nullable(),
  terminalReason: z.string().nullable(),
  generationId: providerGenerationIdSchema.nullable(),
};
export const generationUsageLegSchema = withCost(generationUsageLegShape);
export type GenerationUsageLeg = z.infer<typeof generationUsageLegSchema>;

/** Stored observation scope stays on its parent row, never on the copied accounting leg. */
export const storedGenerationUsageLegSchema = storedWithCost(generationUsageLegShape) satisfies z.ZodType<GenerationUsageLeg>;

// The agent-sdk prices a subscription turn that no invoice bills, so its cost is notional and a rollup counts it apart
// from metered cost.
const NOTIONAL_COST_WIRES: { readonly [W in Wire]: boolean } = {
  "openai-compat": false,
  "anthropic-messages": false,
  "google-generative-ai": false,
  "agent-sdk": true,
  "local-light": false,
};

/** Is the leg's cost notional, a price no invoice bills? The one home of the rule every cost rollup reads. */
export function isNotionalLeg(leg: Pick<GenerationUsageLeg, "wire">): boolean {
  return NOTIONAL_COST_WIRES[leg.wire];
}

function countSum(rows: readonly GenerationUsage[], key: keyof TokenUsage): number | null {
  let sum = 0;
  let known = false;
  for (const row of rows) {
    const value = row[key];
    if (value === null) {
      return null;
    }
    known = true;
    sum += value;
  }
  return known ? sum : null;
}

type PricedRow = Exclude<GenerationUsage | GenerationUsageLeg, UnpricedCostUsage>;

const costComponentSchema = pricedCostDetailsSchema.omit({ totalUsd: true, pricing: true }).keyof();
function detailSum(rows: readonly PricedRow[], key: z.infer<typeof costComponentSchema>): number | null {
  let sum = 0;
  for (const row of rows) {
    const value = row.costDetails?.[key];
    if (value === undefined) {
      return null;
    }
    sum += value;
  }
  return rows.length > 0 ? sum : null;
}

function incompatibleCostBases(rows: readonly (GenerationUsage | GenerationUsageLeg)[]): boolean {
  let notional = false;
  let metered = false;
  for (const row of rows) {
    if (!("wire" in row)) {
      continue;
    }
    if (isNotionalLeg(row)) {
      notional = true;
    } else {
      metered = true;
    }
  }
  return notional && metered;
}

// Every leaf of the price counts, tiers, dated steps and modality rates included, so a new leaf joins the comparison unasked.
function samePricing(a: TokenPricing, b: TokenPricing): boolean {
  return stableStringify(a) === stableStringify(b);
}

function projectedCost(rows: readonly (GenerationUsage | GenerationUsageLeg)[]): CostUsage {
  if (incompatibleCostBases(rows)) {
    return unpricedCost("mixed-cost-bases");
  }
  // One unpriced call leaves the whole sum unknown, for the reason that call gives.
  const unpriced = rows.find((row): row is Extract<typeof row, UnpricedCostUsage> => row.costProvenance === UNRECORDED_COST_PROVENANCE);
  if (unpriced !== undefined) {
    return unpricedCost(unpriced.costDetails.unpricedReason);
  }
  const known = rows.filter((row): row is PricedRow => row.costProvenance !== UNRECORDED_COST_PROVENANCE);
  if (known.length === 0) {
    return unpricedCost("count-unknown");
  }
  const costUsd = known.reduce((sum, row) => sum + row.costUsd, 0);
  const costProvenance = known.some((row) => row.costProvenance === "estimated") ? "estimated" : "measured";
  const promptUsd = detailSum(known, "promptUsd");
  const completionUsd = detailSum(known, "completionUsd");
  const upstreamUsd = detailSum(known, "upstreamUsd");
  const gatewayUsd = detailSum(known, "gatewayUsd");
  const pricing = known[0]?.costDetails?.pricing;
  const commonPricing =
    costProvenance === "estimated" &&
    pricing !== undefined &&
    known.every((row) => row.costDetails?.pricing !== undefined && samePricing(row.costDetails.pricing, pricing));
  return {
    costUsd,
    costProvenance,
    costDetails: {
      totalUsd: costUsd,
      ...(promptUsd === null ? {} : { promptUsd }),
      ...(completionUsd === null ? {} : { completionUsd }),
      ...(upstreamUsd === null ? {} : { upstreamUsd }),
      ...(gatewayUsd === null ? {} : { gatewayUsd }),
      ...(commonPricing ? { pricing } : {}),
    },
  };
}

function projectedDetails(rows: readonly GenerationUsage[]): TokenDetails | null {
  const detail: TokenDetails = {};
  for (const axis of tokenDetailsSchema.keyof().options) {
    const reported = rows.flatMap((row) => row.tokenDetails?.[axis] ?? []);
    if (rows.some((row) => row.tokenDetails?.[axis] !== undefined)) {
      detail[axis] = modalitySchema.options.flatMap((modality) => {
        const members = reported.filter((entry) => entry.modality === modality);
        return members.length === 0 ? [] : [{ modality, tokens: members.reduce((sum, entry) => sum + entry.tokens, 0) }];
      });
    }
  }
  return Object.keys(detail).length === 0 ? null : detail;
}

/** An absent paid axis is unknown, not zero: one unknown leg makes that axis of the total unknown. */
export function projectGenerationUsage(rows: readonly (GenerationUsage | GenerationUsageLeg)[]): GenerationUsage {
  const served = rows[0]?.servedModel ?? null;
  return {
    tokensIn: countSum(rows, "tokensIn"),
    tokensOut: countSum(rows, "tokensOut"),
    cacheReadTokens: countSum(rows, "cacheReadTokens"),
    cacheWriteTokens: countSum(rows, "cacheWriteTokens"),
    reasoningTokens: countSum(rows, "reasoningTokens"),
    servedModel: served !== null && rows.every((row) => row.servedModel === served) ? served : null,
    tokenDetails: projectedDetails(rows),
    ...projectedCost(rows),
    ...(rows.length === 1 && rows[0]?.responseCache !== undefined ? { responseCache: rows[0].responseCache } : {}),
  };
}

/** Image provenance already has a scalar cost. Rows written without a recorded source keep it unknown, never fabricated.
 *  The cost provenance admits every value the column holds, `estimated` included, so a stored row, the gallery read and
 *  a backup file all carry it as it is; a live generation never produces one ({@link ImageGenerationUsage}). */
export const generationUsageDetailsSchema = z.strictObject({
  ...generationUsageShape,
  cacheReadTokens: tokenUsageSchema.shape.cacheReadTokens.nullable(),
  cacheWriteTokens: tokenUsageSchema.shape.cacheWriteTokens.nullable(),
  costDetails: costDetailsSchema.nullable(),
  costProvenance: tokenProvenanceSchema.nullable(),
});
export type GenerationUsageDetails = z.infer<typeof generationUsageDetailsSchema>;

export type ChatUsage = GenerationUsage & {
  readonly model: ModelId;
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
};

/** The V4-shaped nested usage the Vercel SDK reports, re-spelled structurally so the fold has one input
 *  shape per hosted wire and no `@ai-sdk/provider` type crosses the contract. */
export interface NestedUsage {
  readonly inputTokens?: { readonly total?: number | undefined; readonly cacheRead?: number | undefined; readonly cacheWrite?: number | undefined } | undefined;
  readonly outputTokens?: { readonly total?: number | undefined; readonly reasoning?: number | undefined } | undefined;
}

export function foldTokenUsage(usage: NestedUsage | undefined): TokenUsage {
  return {
    tokensIn: usage?.inputTokens?.total ?? null,
    tokensOut: usage?.outputTokens?.total ?? null,
    cacheReadTokens: usage?.inputTokens?.cacheRead ?? 0,
    cacheWriteTokens: usage?.inputTokens?.cacheWrite ?? 0,
    reasoningTokens: usage?.outputTokens?.reasoning ?? null,
  };
}

/** nested → flat. `cacheRead`/`cacheWrite` default to 0 (a wire that reports no cache has none); the
 *  totals stay `null` when the wire reported nothing at all. */
export function foldNestedUsage(
  usage: NestedUsage | undefined,
  fill: { readonly model: ModelId; readonly contextWindow: number | null; readonly maxOutputTokens: number | null },
): Omit<ChatUsage, "costUsd" | "costDetails" | "costProvenance"> {
  return {
    ...foldTokenUsage(usage),
    servedModel: null,
    tokenDetails: null,
    model: fill.model,
    contextWindow: fill.contextWindow,
    maxOutputTokens: fill.maxOutputTokens,
  };
}
