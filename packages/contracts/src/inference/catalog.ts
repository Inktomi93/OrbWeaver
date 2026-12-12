// The catalog ENTRY shapes — what a provider's model list hands the picker and the synthesis.
// `ModelCatalogEntry` is the OpenRouter-shaped row (the only catalog that carries modalities/pricing/reasoning); an OpenAI-compatible
// `/v1/models` yields ids (+ a window when the server reports one) into the same shape with the rest null;
// `AgentSdkModel` is the daemon's `supportedModels()` row, a SEPARATE snapshot never co-mingled.

import { z } from "zod";
import { effortLevelSchema } from "./capability/generation.ts";
import { TOOL_CHOICE_FORM_FLAGS } from "./features.ts";
import { modelKindSchema } from "./kinds.ts";
import { tokenPricingSchema } from "./pricing.ts";
import { providerIdSchema } from "./provider-id.ts";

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

/** The `supportedParameters` member without which an upstream ignores every `tool_choice` form. */
export const TOOL_CHOICE_PARAMETER = "tool_choice";

/** The `supportedParameters` member that says a model takes a structured `response_format`. */
export const STRUCTURED_OUTPUTS_PARAMETER = "structured_outputs";

/** The `supportedParameters` member that says a model returns token logprobs. */
export const LOGPROBS_PARAMETER = "logprobs";

/** A retirement a vendor's list announces for a model: the UTC day it stops answering, and the model the vendor names
 *  to move to where it names one. Every list reader folds its own spelling (OpenAI `shutdown_date`, OpenRouter
 *  `expiration_date`, NanoGPT `retirement_date` and `successor`) into this one shape. */
export const modelRetirementSchema = z
  .object({
    date: z.iso.date(),
    successor: z.string().min(1).optional(),
  })
  .strip();
export type ModelRetirement = z.infer<typeof modelRetirementSchema>;

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
export const modelCatalogEntrySchema = z
  .object({
    google: googleModelInfoSchema.optional(),
    id: z.string(),
    name: z.string(),
    /** One line on when to pick this model over its neighbours; the built-in catalog and the Claude subscription's own model list state one. */
    description: z.string().optional(),
    /** Only OpenRouter's catalog carries a kind; every other `/v1/models` is kindless. */
    kind: modelKindSchema.optional(),
    contextLength: z.number().positive().nullable(),
    /** The route price the list states, in the one price vocabulary every cost reads ({@link TokenPricing}), prompt-length
     *  steps included. Absent is unpriced: a list that states half a price, a rate the estimate cannot add (a per-request
     *  fee), or the router's negative no-price marker reads as unpriced, never as free. */
    pricing: tokenPricingSchema.optional(),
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
    /** The router's per-model endpoint list: the URL it was read from, and what each upstream the router may send this
     *  model to states for itself. Absent ⇒ that list was not read, so only the model-level row speaks; no endpoints ⇒ it
     *  was read and named none. */
    upstreams: z
      .object({
        url: z.url(),
        endpoints: z.array(
          z
            .object({
              supportedParameters: z.array(z.string()),
              /** Which `tool_choice` forms this upstream honours; absent ⇒ it states none. */
              toolChoice: z.object(TOOL_CHOICE_FORM_FLAGS).strip().optional(),
              implicitCaching: z.boolean().optional(),
            })
            .strip(),
        ),
      })
      .strip()
      .optional(),
    /** The catalog id whose MODEL facts this row shares, when the catalog itself says so: a floating alias's named
     *  target. The capability rows match on it; the row's own advertised fields still describe the row. Absent ⇒ the
     *  id is its own model. */
    aliasOf: z.string().optional(),
    /** The shutdown the list announces for this model. Absent ⇒ none announced. */
    retirement: modelRetirementSchema.optional(),
    /** The lowest subscription plan of the provider's own that serves this model, in the provider's word. The list is
     *  not filtered by the account's plan, which no list states, so a model above it still lists. Absent ⇒ none named. */
    minimumPlan: z.string().optional(),
  })
  .strip();
export type ModelCatalogEntry = z.infer<typeof modelCatalogEntrySchema>;

/** The kinds a list could not read when the catalog lists them apart (OpenRouter's embeddings and rerank lists). */
const missingKindsSchema = z.array(modelKindSchema);

/** One model-list answer for a provider, saved row or draft. `listed: false` carries WHY — a failed dial and
 *  an empty list both land here with their own reason, so a failure never reads as "listed no models". Both
 *  branches are strict: a stray `models` on `listed: false` is a wrong answer, and it is rejected, not stripped.
 *  `keyRefused` says the provider refused the key the list was read under, by the rule a chat turn strikes a key by.
 *  `keyUnchecked` says a list that answers without a key listed, but the row's key check got no verdict on the key.
 *  `missingKinds` says the list answered without the models of those kinds, which a list of its own carries.
 *  `detectedServer` names the built-in local server the draft's URL answers as; only a draft read for a row that detects
 *  fills it, and it is absent when the server answered and is none of the known ones.
 *  `proxy` says the URL is a model proxy, whose server is a per-model fact: a draft read with its model asks again.
 *  `modelNotLoaded` says the proxy has not loaded the model asked about, so no server was named for it. */
export const modelListingSchema = z.discriminatedUnion("listed", [
  z.strictObject({
    listed: z.literal(true),
    models: z.array(modelCatalogEntrySchema),
    keyUnchecked: z.literal(true).optional(),
    missingKinds: missingKindsSchema.optional(),
    detectedServer: providerIdSchema.optional(),
    proxy: z.literal(true).optional(),
    modelNotLoaded: z.literal(true).optional(),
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
  agentSdkModels: z.int().nonnegative().nullable(),
});
export type CatalogRefreshResult = z.infer<typeof catalogRefreshResultSchema>;
