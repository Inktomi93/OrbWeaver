// `capabilityOverrideSchema` — THE ONE shape for every capability statement that is not synthesized: a
// curated JSON row (`capability/sources/curated/*.json`), a connection's `declared` block, a plugin's
// `capabilities: [...]` manifest entry. Three scopes, one parser, one panel. Every field is PARTIAL: a
// higher evidence tier overrides only what it states (§6.2).
//
// `match` exists because two live curated cells are functions of (id × wire-shape), not of id alone —
// `anthropicPrefill` is false on the CLI transport, `midConversationSystem` true ONLY there — so a model row
// may repeat per (wire, api) arm. A connection's `declared` block carries NO `match` (it is that row's).
// `match.model` is a regex SOURCE string; the package's shared row compiler (`capability/sources/rows.ts`, serving
// the curated AND measured tiers) is the ONLY place it is compiled, beside `families.ts` — a prose fence only (no
// gate on the tree spells it).

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { z } from "zod";
import { chatApiSchema } from "../apis.ts";
import { evidenceTierSchema } from "../evidence.ts";
import { declaredPathSchema, endpointFeaturesSchema, NATIVE_CHAT_APIS, SAMPLER_ENVELOPES } from "../features.ts";
import { modelKindSchema } from "../kinds.ts";
import { PROVIDER_ORIGINS, providerIdSchema } from "../provider-id.ts";
import { WIRES } from "../wires.ts";
import { embeddingCapabilitySchema } from "./embedding.ts";
import { ROW_DERIVATIONS } from "./facts.ts";
import { generationCapabilitySchema } from "./generation.ts";
import { rerankCapabilitySchema } from "./rerank.ts";

const matchRouteFields = {
  provider: providerIdSchema.optional(),
  wire: z.enum(WIRES).optional(),
  api: chatApiSchema.optional(),
  /** The route's path under its server (`ProviderRoute.path`): a fact one of two same-api routes alone holds. */
  path: declaredPathSchema.optional(),
  /** The chat route the connection's folded `features.nativeChat` selects: a server's native route and its
   *  `/v1` route take different request fields (D310). */
  nativeChat: z.enum(NATIVE_CHAT_APIS).optional(),
  /** The envelope the connection's folded `features.samplerEnvelope` names: its server's own processors take samplers
   *  the stock server does not. */
  samplerEnvelope: z.enum(SAMPLER_ENVELOPES).optional(),
  /** The provider row's origin (`providerOriginOf`): an authored row matches a row written for every server of its kind. */
  origin: z.enum(PROVIDER_ORIGINS).optional(),
};

const capabilityMatchSchema = z.union(
  [
    z.object({ ...matchRouteFields, model: z.string().min(1), ids: z.never().optional() }).strip(),
    z.object({ ...matchRouteFields, model: z.never().optional(), ids: z.array(z.string().min(1)).min(1) }).strip(),
  ],
  { error: "a match names `model` (a regex) or `ids`, not both" },
);

/** A DATED, CITED provenance line: which tier this row is evidence at, when, and where the reader can look. */
const capabilityEvidenceSchema = z
  .object({
    tier: evidenceTierSchema,
    dated: z.string().min(1),
    cite: z.string().min(1),
  })
  .strip();

const deepPartialGeneration = generationCapabilitySchema.partial().extend({
  reasoning: generationCapabilitySchema.shape.reasoning.partial().optional(),
  output: generationCapabilitySchema.shape.output.partial().optional(),
  context: generationCapabilitySchema.shape.context.partial().optional(),
  turns: generationCapabilitySchema.shape.turns.unwrap().partial().optional(),
  // `tools` stays WHOLE: its presence means "accepts tools[]", so a row stating a sub-fact must also state
  // `parallel` — refused at parse rather than accepted and dropped by the fold. It still MERGES field by field.
  // `null` states the absence a partial cannot: the model takes no `tools[]`, whatever a lower tier reported.
  tools: generationCapabilitySchema.shape.tools.unwrap().nullable().optional(),
});

/** Why a model a provider's list names serves no task this app sends on that wire: it is reached only through another of
 *  the vendor's APIs, or its only input is one no task sends. */
export const UNLISTED_REASONS = ["api-not-on-wire", "input-no-task-sends"] as const;

/** A model every list reader leaves off the list, why, and the vendor's own words for it. */
const catalogUnlistedSchema = z.object({ reason: z.enum(UNLISTED_REASONS), cite: z.string().min(1) }).strip();
export type CatalogUnlisted = z.infer<typeof catalogUnlistedSchema>;

/** How a catalog presents the model in the picker: a readable name and one line on when to pick it, or that no picker
 *  lists it at all. */
const catalogPresentationSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    unlisted: catalogUnlistedSchema.optional(),
  })
  .strip();

export const capabilityOverrideSchema = z
  .object({
    match: capabilityMatchSchema.optional(),
    catalog: catalogPresentationSchema.optional(),
    kind: modelKindSchema.optional(),
    generation: deepPartialGeneration.optional(),
    embedding: embeddingCapabilitySchema.partial().optional(),
    rerank: rerankCapabilitySchema.partial().optional(),
    features: endpointFeaturesSchema.optional(),
    evidence: capabilityEvidenceSchema.optional(),
    /** The derivations the row's evidence states as a rule rather than as a number: `input-limit` is a vendor that
     *  states only the pair, so the input cap is the window less the output cap. */
    derive: z.array(z.enum(ROW_DERIVATIONS)).optional(),
  })
  .strip();
export type CapabilityOverride = z.infer<typeof capabilityOverrideSchema>;
/** The AUTHORING shape (`z.input`) — what a curated row module `satisfies`, so a typo is a `tsc` error before
 *  the zod parse ever runs. */
export type CapabilityOverrideInput = z.input<typeof capabilityOverrideSchema>;

// A limit a user declares is a count of tokens. Zero, a negative or a fraction would reach the history fit as a window
// or the send as a reply cap, so the write refuses it; curated and advertised evidence keep the wider number schema.
const declaredTokenCount = z.number().int().positive();
const declaredGeneration = deepPartialGeneration.extend({
  context: deepPartialGeneration.shape.context
    .unwrap()
    .extend({ window: declaredTokenCount.optional(), maxInputTokens: declaredTokenCount.optional() })
    .optional(),
  output: deepPartialGeneration.shape.output
    .unwrap()
    .extend({ maxTokens: generationCapabilitySchema.shape.output.shape.maxTokens.extend({ max: declaredTokenCount }).optional() })
    .optional(),
});

/** A connection's `declared` block: an override with no `match` (it is that row's), no `evidence` (it IS the
 *  `declared` tier), no `catalog` (a row is not a catalog entry) and no `derive` (a user states the number itself). */
export const declaredCapabilitySchema = capabilityOverrideSchema.omit({ match: true, evidence: true, catalog: true, derive: true }).extend({
  generation: declaredGeneration.optional(),
  embedding: embeddingCapabilitySchema.omit({ localTextEncoding: true }).partial().strict().optional(),
  // A reranker's ONNX serving picks the files the shared in-process cache loads for every user of that model, so
  // it is shipped curated data only; a connection that states it is refused, never silently dropped.
  rerank: rerankCapabilitySchema.omit({ onnx: true }).partial().strict().optional(),
});
export type DeclaredCapability = z.infer<typeof declaredCapabilitySchema>;
