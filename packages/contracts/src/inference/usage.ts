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

import type { Branded, ModelId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { z } from "zod";
import { tokenProvenanceSchema } from "../chat/token-provenance.ts";
import { normalizedFinishReasonSchema } from "./finish-reasons.ts";
import { modalitySchema } from "./modalities.ts";
import { providerIdSchema } from "./provider-id.ts";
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

/** The rate one input modality is charged at apart from the base input rate; a modality the price does not name pays
 *  the base rate. It carries no cache rate: no wire reports a cache read's modality, so a cached turn that carried a
 *  modality billed apart is never priced (`promptUsdOf`). */
const modalityRateSchema = z.strictObject({ inputPerMTok: usd });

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

const UNRECORDED_COST = { costUsd: null, costDetails: null, costProvenance: "unrecorded" } as const satisfies CostUsage;

/** What an estimate prices: the counts, and the provider's input split for a price that bills a modality apart. */
export type PricedUsage = Pick<TokenUsage, "tokensIn" | "tokensOut" | "cacheReadTokens" | "cacheWriteTokens"> & {
  readonly tokenDetails: TokenDetails | null;
};

// The prompt's dollars at the applied rates, or null when the counts cannot establish a complete price.
function promptUsdOf(usage: PricedUsage & Readonly<Record<"tokensIn" | "cacheReadTokens" | "cacheWriteTokens", number>>, rates: PriceRates): number | null {
  const uncached = usage.tokensIn - usage.cacheReadTokens - usage.cacheWriteTokens;
  // Overlapping provider creation/read counts, or a cache count with no applicable rate, cannot establish a price.
  if (
    uncached < 0 ||
    (usage.cacheReadTokens > 0 && rates.cacheReadPerMTok === undefined) ||
    (usage.cacheWriteTokens > 0 && rates.cacheWritePerMTok === undefined)
  ) {
    return null;
  }
  const cached = usage.cacheReadTokens * (rates.cacheReadPerMTok ?? 0) + usage.cacheWriteTokens * (rates.cacheWritePerMTok ?? 0);
  const rated = Object.entries(rates.inputByModality ?? {});
  if (rated.length === 0) {
    return (uncached * rates.inputPerMTok + cached) / TOKENS_PER_MTOK;
  }
  // A modality billed apart needs the provider's own input split; without it the turn may have carried that modality.
  const reported = usage.tokenDetails?.input;
  if (reported === undefined) {
    return null;
  }
  let ratedTokens = 0;
  let ratedUsd = 0;
  for (const [modality, rate] of rated) {
    const tokens = reported.filter((entry) => entry.modality === modality).reduce((sum, entry) => sum + entry.tokens, 0);
    ratedTokens += tokens;
    ratedUsd += tokens * rate.inputPerMTok;
  }
  // The split counts cached tokens with the rest and no per-modality cache split is kept, so a cached turn that carried
  // a modality billed apart cannot say which rate its cached tokens owe.
  if (ratedTokens > uncached || (ratedTokens > 0 && usage.cacheReadTokens + usage.cacheWriteTokens > 0)) {
    return null;
  }
  return ((uncached - ratedTokens) * rates.inputPerMTok + ratedUsd + cached) / TOKENS_PER_MTOK;
}

/**
 * The estimated cost of `usage` at a route's configured `pricing`, at the price in force at `at` (epoch ms). It is an
 * estimate whatever the counts' own provenance, since no provider stated the charge, and `unrecorded` when a count is
 * unknown, no price applies, or the counts cannot establish a complete price: a partial sum is never presented as the cost.
 */
export function estimatedCostOf(pricing: TokenPricing | undefined, usage: PricedUsage, at: number): CostUsage {
  const { tokensIn, tokensOut, cacheReadTokens, cacheWriteTokens } = usage;
  if (pricing === undefined || tokensIn === null || tokensOut === null || cacheReadTokens === null || cacheWriteTokens === null) {
    return UNRECORDED_COST;
  }
  // The whole request is charged at the tier its prompt fell in; the prompt counts every input token, cache reads
  // and writes included.
  const rates = ratesFor(pricing, tokensIn, at);
  const promptUsd = promptUsdOf({ ...usage, tokensIn, cacheReadTokens, cacheWriteTokens }, rates);
  const completionUsd = (tokensOut / TOKENS_PER_MTOK) * rates.outputPerMTok;
  // A declared or listed price can be large enough to overflow; an infinite cost is no estimate.
  if (promptUsd === null || !Number.isFinite(promptUsd + completionUsd)) {
    return UNRECORDED_COST;
  }
  const totalUsd = promptUsd + completionUsd;
  return { costUsd: totalUsd, costDetails: { totalUsd, promptUsd, completionUsd, pricing }, costProvenance: "estimated" };
}

/** Per-phase / per-party upstream cost breakdown — the ONE parser for `message_variants.cost_details`. */
export const costDetailsSchema = z.strictObject({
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
export type CostDetails = z.infer<typeof costDetailsSchema>;

export const costUsageSchema = z.strictObject({
  costUsd: usd.nullable(),
  costDetails: costDetailsSchema.nullable(),
  costProvenance: tokenProvenanceSchema,
});
export type CostUsage = Readonly<z.infer<typeof costUsageSchema>>;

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
});
export type TokenDetails = z.infer<typeof tokenDetailsSchema>;

export const generationUsageSchema = tokenUsageSchema.extend({
  responseCache: responseCacheSchema.optional(),
  servedModel: z.string().min(1).nullable(),
  tokenDetails: tokenDetailsSchema.nullable(),
  ...costUsageSchema.shape,
});
export type GenerationUsage = z.infer<typeof generationUsageSchema>;

/** Database rows include private identity columns; project the normalized fields without widening wire output. */
export const storedGenerationUsageSchema = generationUsageSchema.strip() satisfies z.ZodType<GenerationUsage>;

/** One completed SDK observation. numTurns/modelCalls is reported SDK cardinality, not inferred HTTP calls.
 * Private funding/connection context belongs to the retained chat observation, never this copied provenance. */
export const generationUsageLegSchema = generationUsageSchema.extend({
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
});
export type GenerationUsageLeg = z.infer<typeof generationUsageLegSchema>;

/** Stored observation scope stays on its parent row, never on the copied accounting leg. */
export const storedGenerationUsageLegSchema = generationUsageLegSchema.strip() satisfies z.ZodType<GenerationUsageLeg>;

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

const costComponentSchema = costDetailsSchema.omit({ totalUsd: true, pricing: true }).keyof();
function detailSum(rows: readonly GenerationUsage[], key: z.infer<typeof costComponentSchema>): number | null {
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
    if (row.wire === "agent-sdk") {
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
  const known = rows.filter((row): row is GenerationUsage & { costUsd: number } => row.costUsd !== null);
  if (incompatibleCostBases(rows) || known.length === 0 || known.length !== rows.length) {
    return { costUsd: null, costDetails: null, costProvenance: "unrecorded" };
  }
  const costUsd = known.reduce((sum, row) => sum + row.costUsd, 0);
  let costProvenance: CostUsage["costProvenance"] = "measured";
  if (known.some((row) => row.costProvenance === "unrecorded")) {
    costProvenance = "unrecorded";
  } else if (known.some((row) => row.costProvenance === "estimated")) {
    costProvenance = "estimated";
  }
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

/** Image provenance already has a scalar cost. Rows written without a recorded source keep it unknown, never fabricated. */
export const generationUsageDetailsSchema = generationUsageSchema.omit({ costUsd: true }).extend({
  cacheReadTokens: tokenUsageSchema.shape.cacheReadTokens.nullable(),
  cacheWriteTokens: tokenUsageSchema.shape.cacheWriteTokens.nullable(),
  costProvenance: tokenProvenanceSchema.nullable(),
});
export type GenerationUsageDetails = z.infer<typeof generationUsageDetailsSchema>;

export interface ChatUsage extends GenerationUsage {
  readonly model: ModelId;
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
}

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
