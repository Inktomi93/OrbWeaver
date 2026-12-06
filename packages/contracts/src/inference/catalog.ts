// The catalog ENTRY shapes — what a provider's model list hands the picker and the synthesis.
// `ModelCatalogEntry` is the OpenRouter-shaped row (the only catalog that carries modalities/pricing/reasoning); an OpenAI-compatible
// `/v1/models` yields ids (+ a window when the server reports one) into the same shape with the rest null;
// `AgentSdkModel` is the daemon's `supportedModels()` row, a SEPARATE snapshot never co-mingled.

import { z } from "zod";
import { effortLevelSchema } from "./capability/generation.ts";
import { modelKindSchema } from "./kinds.ts";
import type { TokenPricing } from "./usage.ts";
import { TOKENS_PER_MTOK } from "./usage.ts";

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
const googleModelInfoSchema = z
  .object({
    thinking: z.boolean().optional(),
    maxTemperature: z.number().optional(),
    topP: z.number().optional(),
    topK: z.number().optional(),
  })
  .strip();

/** The `supportedParameters` member that says a model takes `tools[]`, OpenRouter's spelling, which a list stating
 *  tool support in another field is written with too. */
export const TOOLS_PARAMETER = "tools";

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
export const modelCatalogEntrySchema = z
  .object({
    google: googleModelInfoSchema.optional(),
    id: z.string(),
    name: z.string(),
    /** One line on when to pick this model over its neighbours; the built-in catalog and the Claude subscription's own model list state one. */
    description: z.string().optional(),
    /** Only OpenRouter's catalog carries a kind; every other `/v1/models` is kindless (§5.7 `kindOf`). */
    kind: modelKindSchema.optional(),
    contextLength: z.number().positive().nullable(),
    /** USD per token (OpenRouter reports as strings — normalized to number here); null when unpriced. A negative price is
     *  the router's no-price marker (`-1` on its auto-routing rows), never a rate, so no entry carries one and a stored
     *  snapshot that does is refused and fetched again. */
    promptPrice: z.number().nonnegative().nullable(),
    completionPrice: z.number().nonnegative().nullable(),
    cacheReadPrice: z.number().nonnegative().nullable(),
    cacheWritePrice: z.number().nonnegative().nullable(),
    /** The prompt-length steps a router states for this model (OpenRouter's `pricing.overrides` that carry a
     *  `min_prompt_tokens`), USD per token like the four prices above. A request whose prompt is strictly longer than a
     *  step's threshold is charged that step's prices for the whole request. */
    priceTiers: z
      .array(
        z
          .object({
            minPromptTokens: z.int().positive(),
            promptPrice: z.number().nonnegative(),
            completionPrice: z.number().nonnegative(),
            cacheReadPrice: z.number().nonnegative().optional(),
            cacheWritePrice: z.number().nonnegative().optional(),
          })
          .strip(),
      )
      .optional(),
    /** Free strings as the catalog spells them; `parseModalities` folds them into `Modality[]`. */
    inputModalities: z.array(z.string()),
    outputModalities: z.array(z.string()).optional(),
    supportedParameters: z.array(z.string()),
    maxCompletionTokens: z.number().nullable().optional(),
    reasoning: z
      .object({
        mandatory: z.boolean(),
        defaultEnabled: z.boolean().optional(),
        supportedEfforts: z.array(z.string()).nullable().optional(),
        defaultEffort: z.string().nullable().optional(),
        supportsMaxTokens: z.boolean().optional(),
      })
      .strip()
      .nullable()
      .optional(),
    /** The catalog id whose MODEL facts this row shares, when the catalog itself says so: a floating alias's named
     *  target, or the base id a variant suffix (`:batch`) shares a canonical slug with. The capability rows match
     *  on it; the row's own advertised fields still describe the row. Absent ⇒ the id is its own model. */
    aliasOf: z.string().optional(),
  })
  .strip();
export type ModelCatalogEntry = z.infer<typeof modelCatalogEntrySchema>;

/** The route price a router's own catalog row states, per million tokens, steps included. Only a row that states both
 *  halves is priced: a blank price is unpriced, never free. */
export function catalogEntryPricing(entry: ModelCatalogEntry | undefined): TokenPricing | undefined {
  if (entry === undefined || entry.promptPrice === null || entry.completionPrice === null) {
    return;
  }
  const tiers = entry.priceTiers?.map((tier) => ({
    minPromptTokens: tier.minPromptTokens,
    inputPerMTok: tier.promptPrice * TOKENS_PER_MTOK,
    outputPerMTok: tier.completionPrice * TOKENS_PER_MTOK,
    ...(tier.cacheReadPrice === undefined ? {} : { cacheReadPerMTok: tier.cacheReadPrice * TOKENS_PER_MTOK }),
    ...(tier.cacheWritePrice === undefined ? {} : { cacheWritePerMTok: tier.cacheWritePrice * TOKENS_PER_MTOK }),
  }));
  return {
    inputPerMTok: entry.promptPrice * TOKENS_PER_MTOK,
    outputPerMTok: entry.completionPrice * TOKENS_PER_MTOK,
    ...(entry.cacheReadPrice === null ? {} : { cacheReadPerMTok: entry.cacheReadPrice * TOKENS_PER_MTOK }),
    ...(entry.cacheWritePrice === null ? {} : { cacheWritePerMTok: entry.cacheWritePrice * TOKENS_PER_MTOK }),
    ...(tiers === undefined || tiers.length === 0 ? {} : { tiers }),
  };
}

/** The kinds a list could not read when the catalog lists them apart (OpenRouter's embeddings and rerank lists). */
const missingKindsSchema = z.array(modelKindSchema);

/** One model-list answer for a provider, saved row or draft. `listed: false` carries WHY — a failed dial and
 *  an empty list both land here with their own reason, so a failure never reads as "listed no models". Both
 *  branches are strict: a stray `models` on `listed: false` is a wrong answer, and it is rejected, not stripped.
 *  `keyRefused` says the provider refused the key the list was read under, by the rule a chat turn strikes a key by.
 *  `keyUnchecked` says a list that answers without a key listed, but the row's key check got no verdict on the key.
 *  `missingKinds` says the list answered without the models of those kinds, which a list of its own carries. */
export const modelListingSchema = z.discriminatedUnion("listed", [
  z.strictObject({
    listed: z.literal(true),
    models: z.array(modelCatalogEntrySchema),
    keyUnchecked: z.literal(true).optional(),
    missingKinds: missingKindsSchema.optional(),
  }),
  z.strictObject({ listed: z.literal(false), reason: z.string(), keyRefused: z.literal(true).optional() }),
]);
export type ModelListing = z.infer<typeof modelListingSchema>;

// Strip mode: also reads upstream responses.
export const agentSdkModelSchema = z
  .object({
    /** The alias the daemon accepts (`sonnet`/`opus`/`haiku`, or a version-only id). */
    alias: z.string(),
    /** The canonical wire id `alias` resolves to today; `null` when the daemon omits it. */
    resolvedModel: z.string().nullable(),
    displayName: z.string(),
    description: z.string(),
    supportsEffort: z.boolean(),
    effortLevels: z.array(effortLevelSchema),
    supportsAdaptiveThinking: z.boolean(),
  })
  .strip();
export type AgentSdkModel = z.infer<typeof agentSdkModelSchema>;

/** What one forced catalog refresh did. `complete`: every list answered, `models` counts them. `partial`: the
 *  catalog answered without the lists of `missingKinds`, so the refresh is not held and the earlier snapshot stays.
 *  `failed`: nothing answered. `cleared`: a provider whose lists are read on demand (an endpoint row, the agent-sdk
 *  daemon) dropped what it held, so its next read asks again and there is nothing to count. */
export const catalogRefreshOutcomeSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("complete"), models: z.int().nonnegative() }),
  z.strictObject({ state: z.literal("partial"), models: z.int().nonnegative(), missingKinds: missingKindsSchema, reason: z.string() }),
  z.strictObject({ state: z.literal("failed"), reason: z.string() }),
  z.strictObject({ state: z.literal("cleared") }),
]);
export type CatalogRefreshOutcome = z.infer<typeof catalogRefreshOutcomeSchema>;

/** The `refresh-model-catalog` workload's result: no provider entry shape leaks into the queue's wire. The agent-sdk
 *  lane is `null` BY DESIGN: the daemon catalog is warmed on demand under a USER's own token — there is no host
 *  credential for a scheduled workload to spawn the runtime with. */
export const catalogRefreshResultSchema = z.strictObject({
  catalog: catalogRefreshOutcomeSchema,
  agentSdkModels: z.number().nullable(),
});
export type CatalogRefreshResult = z.infer<typeof catalogRefreshResultSchema>;
