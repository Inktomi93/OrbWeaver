// `ChatUsage` — the NORMALIZED per-turn accounting core every wire reduces to. What a wire cannot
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
// `costDetails` is ALSO the read-seam parser for `message_variants.cost_details` (a PARSED JSON sidecar:
// `costDetailsSchema` is its one parser, a malformed blob degrades at the reader, never a cast).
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
import { MS_PER_HOUR, MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";
import type { TokenProvenance } from "../chat/token-provenance.ts";
import { combineTokenProvenance, tokenProvenanceSchema } from "../chat/token-provenance.ts";
import { normalizedFinishReasonSchema } from "./finish-reasons.ts";
import type { Modality } from "./modalities.ts";
import { isModality, modalitySchema } from "./modalities.ts";
import type { PriceRates, TokenPricing } from "./pricing.ts";
import { PRICE_WEEKDAYS, tokenPricingSchema } from "./pricing.ts";
import type { PromptCacheTtl } from "./prompt-cache.ts";
import { PROMPT_CACHE_LONG_TTL } from "./prompt-cache.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { RouteKey } from "./route-key.ts";
import { routeKeySchema } from "./route-key.ts";
import type { Wire } from "./wires.ts";
import { WIRE_DEFS, wireSchema } from "./wires.ts";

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

type ModalityRates = NonNullable<TokenPricing["inputByModality"]>;
type ModalityRate = NonNullable<ModalityRates[keyof ModalityRates]>;
type PricingTier = NonNullable<TokenPricing["tiers"]>[number];
type PriceStep = NonNullable<TokenPricing["datedSteps"]>[number];
type PriceWindow = NonNullable<TokenPricing["windows"]>[number];

const MINUTES_PER_HOUR = MS_PER_HOUR / MS_PER_MINUTE;

// The price in force at `at` (epoch ms): the step with the latest `from` not after it (a later step wins a tie), or
// the base price before every step.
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

// Whether `window` is open at `at` (epoch ms): on one of its days, if it names any, and between its clock bounds, an end
// at or before the start running past midnight.
function windowOpen(window: PriceWindow, at: number): boolean {
  const instant = new Date(at);
  const day = PRICE_WEEKDAYS[instant.getUTCDay()];
  if (window.days !== undefined && (day === undefined || !window.days.includes(day))) {
    return false;
  }
  const minute = instant.getUTCHours() * MINUTES_PER_HOUR + instant.getUTCMinutes();
  return window.startMinute < window.endMinute
    ? minute >= window.startMinute && minute < window.endMinute
    : minute >= window.startMinute || minute < window.endMinute;
}

// The base rates in force at `at`: a window's where one is open (a later window wins an overlap), the price's own
// otherwise. A window that states no rate of a kind keeps the base's.
function windowedRates(price: Omit<TokenPricing, "datedSteps">, at: number): Omit<TokenPricing, "datedSteps" | "windows"> {
  const { windows, ...base } = price;
  const open = windows?.findLast((window) => windowOpen(window, at));
  if (open === undefined) {
    return base;
  }
  const { startMinute: _start, endMinute: _end, days: _days, ...rates } = open;
  return { ...base, ...rates };
}

/** The rates a request of `promptTokens` input tokens pays at `at` (epoch ms): the price in force then, its window's rates
 *  where one is open, and over them the tier with the highest threshold the prompt is strictly longer than (a later tier
 *  wins a tie). A tier that states no rate of a kind keeps the rates beneath it. */
export function ratesFor(pricing: TokenPricing, promptTokens: number, at: number): PriceRates {
  // Fast mode and a region are the call's own account, applied over these rates by `billedRatesOf`.
  const { tiers, fast: _fast, regionMultipliers: _region, ...base } = windowedRates(priceInForce(pricing, at), at);
  let applied: PricingTier | undefined;
  for (const tier of tiers ?? []) {
    if (promptTokens > tier.minPromptTokens && (applied === undefined || tier.minPromptTokens >= applied.minPromptTokens)) {
      applied = tier;
    }
  }
  if (applied === undefined) {
    return base;
  }
  // A rate the tier omits is absent from it, so the spread keeps the base's.
  const { minPromptTokens: _threshold, ...stepped } = applied;
  return { ...base, ...stepped };
}

function scaledModality(rate: ModalityRate, factor: number): ModalityRate {
  return { inputPerMTok: rate.inputPerMTok * factor, ...(rate.cacheReadPerMTok === undefined ? {} : { cacheReadPerMTok: rate.cacheReadPerMTok * factor }) };
}

// Every token rate times `factor`; the request fee is no token rate and stays.
function scaledRates(rates: PriceRates, factor: number): PriceRates {
  const { cacheReadPerMTok, cacheWritePerMTok, cacheWrite1hPerMTok, reasoningPerMTok, inputByModality } = rates;
  return {
    ...rates,
    inputPerMTok: rates.inputPerMTok * factor,
    outputPerMTok: rates.outputPerMTok * factor,
    ...(cacheReadPerMTok === undefined ? {} : { cacheReadPerMTok: cacheReadPerMTok * factor }),
    ...(cacheWritePerMTok === undefined ? {} : { cacheWritePerMTok: cacheWritePerMTok * factor }),
    ...(cacheWrite1hPerMTok === undefined ? {} : { cacheWrite1hPerMTok: cacheWrite1hPerMTok * factor }),
    ...(reasoningPerMTok === undefined ? {} : { reasoningPerMTok: reasoningPerMTok * factor }),
    ...(inputByModality === undefined
      ? {}
      : { inputByModality: Object.fromEntries(Object.entries(inputByModality).map(([modality, rate]) => [modality, scaledModality(rate, factor)])) }),
  };
}

// The rates the call pays once the provider's own account of it applies to the rates its prompt length picked: fast
// mode's rates replace them, then the region's factor scales them. Undefined when the call ran fast and the price
// states no fast rates.
function billedRatesOf(pricing: TokenPricing, applied: PriceRates, billed: BilledAs): PriceRates | undefined {
  if (billed.fast === true && pricing.fast === undefined) {
    return undefined;
  }
  const fast = billed.fast === true ? { ...applied, ...pricing.fast } : applied;
  const factor = billed.region === undefined ? undefined : pricing.regionMultipliers?.[billed.region];
  return factor === undefined ? fast : scaledRates(fast, factor);
}

// Why a call's cost went unrecorded.
const UNPRICED_REASONS = [
  // The route has no price, and no provider reported a charge.
  "no-price",
  // A token count the price needs is unknown.
  "count-unknown",
  // The provider's counts contradict each other: cache counts past the prompt, or a modality split past its side.
  "counts-overlap",
  // The provider ran the call in fast mode and the price states no fast rates.
  "fast-rate-missing",
  "cache-read-rate-missing",
  "cache-write-rate-missing",
  // The call's cache writes were sent with one-hour retention and the price states no one-hour write rate.
  "cache-write-1h-rate-missing",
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
  // A stored unrecorded cost that states no reason.
  "unstated",
] as const;
export type UnpricedReason = (typeof UNPRICED_REASONS)[number];
export const unpricedReasonSchema = z.enum(UNPRICED_REASONS);

// The reason an unrecorded cost reads as when its stored sidecar states none.
const UNSTATED_REASON = "unstated" satisfies UnpricedReason;

/** What an estimate prices: the counts, the provider's modality splits for a price that bills a modality apart, and the
 *  retention the call's cache writes were sent with (`null`: none sent, so the vendor's default five-minute write). */
export type PricedUsage = Pick<TokenUsage, "tokensIn" | "tokensOut" | "cacheReadTokens" | "cacheWriteTokens" | "reasoningTokens"> & {
  readonly tokenDetails: TokenDetails | null;
  readonly cacheWriteTtl: PromptCacheTtl | null;
} & BilledAs;

/** How the provider says it ran the call, where that changes the rate: fast mode, and the region it pinned the call to. */
export interface BilledAs {
  readonly fast?: boolean | undefined;
  readonly region?: string | undefined;
}

type PartPrice = { readonly usd: number } | { readonly unpriced: UnpricedReason };

function modalityTokens(entries: readonly { readonly modality: Modality; readonly tokens: number }[], modality: Modality): number {
  return entries.filter((entry) => entry.modality === modality).reduce((sum, entry) => sum + entry.tokens, 0);
}

interface RatedShare {
  readonly uncached: number;
  readonly cached: number;
  readonly dollars: number;
}

const CACHE_TOKEN_FIELDS = ["cacheReadTokens", "cacheWriteTokens"] as const;
/** The usage fields that count prompt-cache tokens: read from the cache, and written to it. */
export type CacheTokenField = (typeof CACHE_TOKEN_FIELDS)[number];

type CachedPromptUsage = PricedUsage & Readonly<Record<CacheTokenField, number>>;

// One rated modality's share of the prompt. A provider's input split counts the modality's cached tokens with the rest, so
// its cache split says how many of them pay the modality's cache rate.
function modalityShareOf(usage: CachedPromptUsage, tokens: number, modality: Modality, rate: ModalityRate): RatedShare | UnpricedReason {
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
  // The price's own key order, so the reason reported for two failing modalities is the first one the price states.
  for (const modality of Object.keys(rates.inputByModality ?? {}).filter(isModality)) {
    const rate = rates.inputByModality?.[modality];
    if (rate === undefined) {
      continue;
    }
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

// The rate the call's cache writes pay, or why the price cannot say. A one-hour write needs the one-hour rate: billing
// it at the default rate would under-report a vendor that charges more for the longer retention.
function cacheWriteRateOf(usage: PricedUsage, rates: PriceRates): number | UnpricedReason {
  if (usage.cacheWriteTtl === PROMPT_CACHE_LONG_TTL) {
    return rates.cacheWrite1hPerMTok ?? "cache-write-1h-rate-missing";
  }
  return rates.cacheWritePerMTok ?? "cache-write-rate-missing";
}

// The prompt's dollars at the applied rates, or why the counts cannot establish a complete price.
function promptPriceOf(usage: PricedUsage & Readonly<Record<"tokensIn" | "cacheReadTokens" | "cacheWriteTokens", number>>, rates: PriceRates): PartPrice {
  const uncached = usage.tokensIn - usage.cacheReadTokens - usage.cacheWriteTokens;
  if (uncached < 0) {
    return { unpriced: "counts-overlap" };
  }
  const writeRate = usage.cacheWriteTokens > 0 ? cacheWriteRateOf(usage, rates) : 0;
  if (typeof writeRate === "string") {
    return { unpriced: writeRate };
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
  return { usd: (baseUsd + rated.dollars + usage.cacheWriteTokens * writeRate) / TOKENS_PER_MTOK };
}

/** A cost no provider reported and no price could establish, with the reason. */
export function unpricedCost(unpricedReason: UnpricedReason): UnpricedCostUsage {
  return { costUsd: null, costDetails: { unpricedReason }, costProvenance: UNRECORDED_PROVENANCE };
}

/** A cost from loose stored columns: a figure with a priced provenance keeps its breakdown; anything else is unrecorded,
 *  for the reason its sidecar gives or, written before reasons were kept, `unstated`. */
export function costUsageOf(costUsd: number | null, costProvenance: TokenProvenance, costDetails: CostDetails | null): CostUsage {
  if (costUsd === null || costProvenance === UNRECORDED_PROVENANCE) {
    return unpricedCost(unpricedReasonOf(costDetails) ?? UNSTATED_REASON);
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
  const rates = billedRatesOf(pricing, ratesFor(pricing, tokensIn, at), usage);
  if (rates === undefined) {
    return unpricedCost("fast-rate-missing");
  }
  const prompt = promptPriceOf({ ...usage, tokensIn, cacheReadTokens, cacheWriteTokens }, rates);
  if ("unpriced" in prompt) {
    return unpricedCost(prompt.unpriced);
  }
  const completion = completionPriceOf(tokensOut, usage.reasoningTokens, rates);
  if ("unpriced" in completion) {
    return unpricedCost(completion.unpriced);
  }
  const promptUsd = prompt.usd;
  const completionUsd = completion.usd;
  // The request fee is neither phase's, so it reaches the total alone; the recorded price states it.
  const totalUsd = promptUsd + completionUsd + (rates.perRequestUsd ?? 0);
  // A declared or listed price can be large enough to overflow; an infinite cost is no estimate.
  if (!Number.isFinite(totalUsd)) {
    return unpricedCost("cost-overflow");
  }
  return { costUsd: totalUsd, costDetails: { totalUsd, promptUsd, completionUsd, pricing }, costProvenance: "estimated" };
}

// The output's dollars: the reasoning share at its own rate where the price bills it apart, the rest at the output rate.
// The provider counts reasoning inside the output tokens, so a reasoning count past them is no count any price bills.
function completionPriceOf(tokensOut: number, reasoningTokens: number | null, rates: PriceRates): PartPrice {
  const reasoningRate = rates.reasoningPerMTok;
  if (reasoningRate === undefined || reasoningRate === rates.outputPerMTok) {
    return { usd: (tokensOut / TOKENS_PER_MTOK) * rates.outputPerMTok };
  }
  if (reasoningTokens === null) {
    return { unpriced: "count-unknown" };
  }
  if (reasoningTokens > tokensOut) {
    return { unpriced: "counts-overlap" };
  }
  return { usd: ((tokensOut - reasoningTokens) * rates.outputPerMTok + reasoningTokens * reasoningRate) / TOKENS_PER_MTOK };
}

// Per-phase / per-party upstream cost breakdown of a recorded cost.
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

// Why an unrecorded cost has no figure.
const unpricedCostDetailsSchema = z.strictObject({ unpricedReason: unpricedReasonSchema });

/** The ONE parser for a stored `cost_details` sidecar: a recorded cost's breakdown or an unrecorded cost's reason. */
export const costDetailsSchema = z.union([unpricedCostDetailsSchema, pricedCostDetailsSchema]);
export type CostDetails = z.infer<typeof costDetailsSchema>;

/** The reason a stored sidecar gives for an unrecorded cost, or null when it holds a recorded cost's breakdown or nothing. */
export function unpricedReasonOf(details: CostDetails | null): UnpricedReason | null {
  return details !== null && "unpricedReason" in details ? details.unpricedReason : null;
}

const UNRECORDED_PROVENANCE = "unrecorded" satisfies TokenProvenance;
// A provenance added to the tuple must be placed on one cost arm or the other before this compiles.
const PRICED_COST_PROVENANCES = everyMember<Exclude<TokenProvenance, typeof UNRECORDED_PROVENANCE>>()(["measured", "estimated"]);

const pricedCostShape = {
  costUsd: usd,
  costDetails: pricedCostDetailsSchema.nullable(),
  costProvenance: z.enum(PRICED_COST_PROVENANCES),
};
const unpricedCostShape = {
  costUsd: z.null(),
  costDetails: unpricedCostDetailsSchema,
  costProvenance: z.literal(UNRECORDED_PROVENANCE),
};

/** A cost and where it came from: a recorded figure with its breakdown, or no figure and the reason. */
export const costUsageSchema = z.discriminatedUnion("costProvenance", [z.strictObject(pricedCostShape), z.strictObject(unpricedCostShape)]);
export type CostUsage = Readonly<z.infer<typeof costUsageSchema>>;
export type UnpricedCostUsage = Extract<CostUsage, { readonly costProvenance: typeof UNRECORDED_PROVENANCE }>;

// Rows and files written before an unrecorded cost carried its reason read as `unstated`; such a row's cost figure, if
// any, was never trusted, so it reads as none. A priced provenance with no figure states nothing either, and reads the same.
function withStatedReason(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("costProvenance" in value)) {
    return value;
  }
  const figureless = !("costUsd" in value) || value.costUsd === null;
  if (value.costProvenance !== UNRECORDED_PROVENANCE && !figureless) {
    return value;
  }
  const details = "costDetails" in value ? value.costDetails : null;
  const stated = typeof details === "object" && details !== null && "unpricedReason" in details;
  return { ...value, costUsd: null, costProvenance: UNRECORDED_PROVENANCE, costDetails: stated ? details : { unpricedReason: UNSTATED_REASON } };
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

/** The one spelling of a call's token counts: every usage shape picks or extends it, or says why it is another concept. */
export const tokenUsageSchema = z.strictObject({
  tokensIn: z.int().nonnegative().nullable(),
  tokensOut: z.int().nonnegative().nullable(),
  cacheReadTokens: z.int().nonnegative().nullable(),
  /** Billable cache-creation count, which may overlap cached reads; not physical writes or storage fees. */
  cacheWriteTokens: z.int().nonnegative().nullable(),
  reasoningTokens: z.int().nonnegative().nullable(),
  /** Where `reasoningTokens` came from: `measured` from the wire's own count, `estimated` from a runtime's guess (the
   *  agent-sdk's `thinking_tokens` frame), `unrecorded` with no count. A row stored before the mark reads `unrecorded`. */
  reasoningTokenProvenance: tokenProvenanceSchema.default(UNRECORDED_PROVENANCE),
});
export type TokenUsage = Readonly<z.infer<typeof tokenUsageSchema>>;

/** A reasoning count with its mark. A count no wire reported is `unrecorded`, so a mark never names an absent figure. */
export function reasoningUsageOf(
  count: number | null | undefined,
  provenance: Exclude<TokenProvenance, typeof UNRECORDED_PROVENANCE>,
): Pick<TokenUsage, "reasoningTokens" | "reasoningTokenProvenance"> {
  return count === null || count === undefined
    ? { reasoningTokens: null, reasoningTokenProvenance: UNRECORDED_PROVENANCE }
    : { reasoningTokens: count, reasoningTokenProvenance: provenance };
}

/** The mark a stored reasoning count carries: `unrecorded` with no count, else the stated mark, and a count no mark was
 *  stated for is the wire's own (`measured`), as an unmarked token count reads. */
export function reasoningMarkOf(count: number | null | undefined, stated: TokenProvenance | undefined): TokenProvenance {
  return count === null || count === undefined ? UNRECORDED_PROVENANCE : (stated ?? "measured");
}

// The count axes of a call's usage; the reasoning mark beside them is no count.
type TokenCountKey = Exclude<keyof TokenUsage, "reasoningTokenProvenance">;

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

// One completed SDK observation. numTurns/modelCalls is reported SDK cardinality, not inferred HTTP calls.
// Private funding/connection context belongs to the retained chat observation, never this copied provenance.
const generationUsageLegShape = {
  ...generationUsageShape,
  /** `estimated` on a call a stop cut short, which no provider reported; a leg stored before the field read `measured`. */
  tokenProvenance: tokenProvenanceSchema.default("measured"),
  model: brandedId("ModelId"),
  /** The provider row the call ran on; read-only beside the route for the rollups that group by provider. */
  provider: providerIdSchema,
  /** The route the call ran on. `null` on a leg stored before legs named their route: nothing is made up for it. */
  route: routeKeySchema.nullable().default(null),
  /** The wire a leg stored before legs named their route ran over, kept as its history; `null` on a leg with a route. */
  wire: wireSchema.nullable().default(null),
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

// The wire a leg ran over: its route's, or the historic wire a leg stored before routes kept. `null` only on a leg
// with neither, which the observation table's CHECK refuses to store.
function legWire(leg: { readonly route: RouteKey | null; readonly wire: Wire | null }): Wire | null {
  return leg.route?.wire ?? leg.wire;
}

/** Is a cost run over `wire` notional, a price no invoice bills? A wire whose backend runs as a child process is the
 *  subscription runtime, which prices a turn no invoice bills; a rollup counts it apart from metered cost. The one
 *  home of the rule every cost reader asks, through a leg or through a reply's sidecar. */
export function isNotionalWire(wire: Wire): boolean {
  return WIRE_DEFS[wire].runtime === "subprocess";
}

/** Is the leg's cost notional? {@link isNotionalWire} on the wire the leg ran over. */
export function isNotionalLeg(leg: Pick<GenerationUsageLeg, "route" | "wire">): boolean {
  const wire = legWire(leg);
  return wire !== null && isNotionalWire(wire);
}

function countSum(rows: readonly GenerationUsage[], key: TokenCountKey): number | null {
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
    if (!("route" in row)) {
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
  const unpriced = rows.find((row): row is Extract<typeof row, UnpricedCostUsage> => row.costProvenance === UNRECORDED_PROVENANCE);
  if (unpriced !== undefined) {
    return unpricedCost(unpriced.costDetails.unpricedReason);
  }
  const known = rows.filter((row): row is PricedRow => row.costProvenance !== UNRECORDED_PROVENANCE);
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

// The summed reasoning count marked as its legs combine: one estimated leg makes the sum an estimate.
function projectedReasoning(rows: readonly GenerationUsage[]): Pick<TokenUsage, "reasoningTokens" | "reasoningTokenProvenance"> {
  const reasoningTokens = countSum(rows, "reasoningTokens");
  if (reasoningTokens === null) {
    return { reasoningTokens, reasoningTokenProvenance: UNRECORDED_PROVENANCE };
  }
  return { reasoningTokens, reasoningTokenProvenance: rows.map((row) => row.reasoningTokenProvenance).reduce(combineTokenProvenance) };
}

/** An absent paid axis is unknown, not zero: one unknown leg makes that axis of the total unknown. */
export function projectGenerationUsage(rows: readonly (GenerationUsage | GenerationUsageLeg)[]): GenerationUsage {
  const served = rows[0]?.servedModel ?? null;
  return {
    tokensIn: countSum(rows, "tokensIn"),
    tokensOut: countSum(rows, "tokensOut"),
    cacheReadTokens: countSum(rows, "cacheReadTokens"),
    cacheWriteTokens: countSum(rows, "cacheWriteTokens"),
    ...projectedReasoning(rows),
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
    ...reasoningUsageOf(usage?.outputTokens?.reasoning, "measured"),
  };
}

/** nested → flat. `cacheRead`/`cacheWrite` default to 0 (a wire that reports no cache has none); the
 *  totals stay `null` when the wire reported nothing at all. */
export function foldNestedUsage(
  usage: NestedUsage | undefined,
  fill: Pick<ChatUsage, "model" | "contextWindow" | "maxOutputTokens">,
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
