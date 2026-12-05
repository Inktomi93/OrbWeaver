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
import { z } from "zod";
import { tokenProvenanceSchema } from "../chat/token-provenance.ts";
import { normalizedFinishReasonSchema } from "./finish-reasons.ts";
import { modalitySchema } from "./modalities.ts";
import { providerIdSchema } from "./provider-id.ts";
import { wireSchema } from "./wires.ts";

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

const priceRates = {
  inputPerMTok: usd,
  outputPerMTok: usd,
  cacheReadPerMTok: usd.optional(),
  cacheWritePerMTok: usd.optional(),
};

/** The rates a request longer than `minPromptTokens` is charged at, for the whole request. A vendor states the
 *  threshold as a prompt length strictly above it, counting every input token, cache reads and writes included. */
export const pricingTierSchema = z.strictObject({ minPromptTokens: z.int().positive(), ...priceRates });
export type PricingTier = z.infer<typeof pricingTierSchema>;

/** One route's price. `tiers` are the prompt-length steps a vendor charges more at; a price with none is flat.
 *  The same schema is the stored parser for `message_variants.cost_details.pricing` and the connection's declared leaf. */
export const tokenPricingSchema = z.strictObject({ ...priceRates, tiers: z.array(pricingTierSchema).min(1).optional() });
export type TokenPricing = z.infer<typeof tokenPricingSchema>;

/** The four rates one request is charged at. */
export type PriceRates = Pick<TokenPricing, "inputPerMTok" | "outputPerMTok" | "cacheReadPerMTok" | "cacheWritePerMTok">;

/** The rates a request of `promptTokens` input tokens pays: the base rates, or the tier with the highest threshold the
 *  prompt is strictly longer than (a later tier wins a tie). A tier that states no cache rate keeps the base's. */
export function ratesFor(pricing: TokenPricing, promptTokens: number): PriceRates {
  let applied: PricingTier | undefined;
  for (const tier of pricing.tiers ?? []) {
    if (promptTokens > tier.minPromptTokens && (applied === undefined || tier.minPromptTokens >= applied.minPromptTokens)) {
      applied = tier;
    }
  }
  const cacheRead = applied?.cacheReadPerMTok ?? pricing.cacheReadPerMTok;
  const cacheWrite = applied?.cacheWritePerMTok ?? pricing.cacheWritePerMTok;
  return {
    inputPerMTok: applied?.inputPerMTok ?? pricing.inputPerMTok,
    outputPerMTok: applied?.outputPerMTok ?? pricing.outputPerMTok,
    ...(cacheRead === undefined ? {} : { cacheReadPerMTok: cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWritePerMTok: cacheWrite }),
  };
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

/** Provider-reported modality subsets. Lists may be partial; never derive totals from their sum. */
export const tokenDetailsSchema = z.strictObject({
  input: z.array(z.strictObject({ modality: modalitySchema, tokens: z.int().nonnegative() })).optional(),
  output: z.array(z.strictObject({ modality: modalitySchema, tokens: z.int().nonnegative() })).optional(),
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

const RATE_KEYS = ["inputPerMTok", "outputPerMTok", "cacheReadPerMTok", "cacheWritePerMTok"] as const satisfies readonly (keyof PriceRates)[];

function sameRates(a: PriceRates, b: PriceRates): boolean {
  return RATE_KEYS.every((key) => a[key] === b[key]);
}

function samePricing(a: TokenPricing, b: TokenPricing): boolean {
  const aTiers = a.tiers ?? [];
  const bTiers = b.tiers ?? [];
  return (
    sameRates(a, b) &&
    aTiers.length === bTiers.length &&
    aTiers.every((tier, index) => {
      const other = bTiers[index];
      return other !== undefined && tier.minPromptTokens === other.minPromptTokens && sameRates(tier, other);
    })
  );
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
