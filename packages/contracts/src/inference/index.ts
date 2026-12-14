// @orb/contracts/inference: the axis vocabulary (wire, provider, connection, modality, task), the per-kind capability
// schemas and reads, the evidence ladder, the endpoint feature schema, derived policy and the record vocabulary every
// wire reduces to. Isomorphic: the client renders the picker from these; the node-only `@orb/inference` package
// executes against them.

export * from "./admin-provider.ts";
export * from "./apis.ts";
export * from "./build-step.ts";
export { BUILTIN_EXAMPLE_BASE_URLS, BUILTIN_IMAGE_BASE_URLS } from "./builtin-providers.ts";
export * from "./cache-policy.ts";
export type { Capability } from "./capability/capability.ts";
export { capabilitySchema } from "./capability/capability.ts";
export type { EmbeddingCapability, EmbedSpaceScope, LeafSpaceRole } from "./capability/embedding.ts";
export { CARD_EMBED_WINDOW_TOKENS, EMBED_LEAF_DEFINES_SPACE, embedLeafLabel, embedLeafReason } from "./capability/embedding.ts";
export type { CapabilityExplanation } from "./capability/explain.ts";
export type { AttemptCite, FactSource, GenerationLeaves, LeafKeys, NodeSpec } from "./capability/facts.ts";
export { capabilityFactsSchema, FACT_SPECS, isGuessed, leafAt, winnerOf } from "./capability/facts.ts";
export type {
  EstimableTurn,
  GenerationCapability,
  ImageSizeTier,
  ReasoningOffMode,
  RoleHandling,
  SamplerKnob,
  SamplerStage,
  SamplingRangeKnob,
  TurnsCapability,
  UserRoleHandling,
} from "./capability/generation.ts";
export {
  EFFORT_LEVELS,
  REASONING_DISPLAY_MODES,
  REASONING_EXECUTION_MODES,
  REASONING_OFF_DEFAULT,
  SAMPLER_KNOBS,
  SAMPLING_RANGE_KNOBS,
  samplerOrderSchema,
  USER_ROLE_HANDLING,
  VERBOSITY_LEVELS,
} from "./capability/generation.ts";
export type { CapabilityBlockName } from "./capability/granularity.ts";
export * from "./capability/index.ts";
export type { DeclaredCapability, DeclaredParam, DeclaredParamValue } from "./capability/override.ts";
export type { GenerationRead } from "./capability/reads.ts";
export {
  canEmbedImages,
  embedDtypeOf,
  isStricterRoleHandling,
  isTurnEstimated,
  isTurnSuggestion,
  maxInputTokensOf,
  SETTABLE_WINDOW_FLOOR,
  settableWindowMax,
  turnSuggestionOf,
  WINDOW_KEYS,
  windowForPreset,
} from "./capability/reads.ts";
export * from "./catalog.ts";
export * from "./compose-axes.ts";
export * from "./connection.ts";
export * from "./connection-draft.ts";
export * from "./connection-ref.ts";
export * from "./connection-view.ts";
export * from "./embed-space-change-preview.ts";
export * from "./embed-space-facts.ts";
export * from "./evidence.ts";
export * from "./features.ts";
export * from "./finish-reasons.ts";
export * from "./image-refusal.ts";
export * from "./kinds.ts";
export * from "./local-light-config.ts";
export * from "./media-quality.ts";
export * from "./modalities.ts";
export * from "./model-delta.ts";
export * from "./model-schema.ts";
export * from "./modelled-knobs.ts";
export type {
  BindBuddyRoleOp,
  BuddyRoleStanding,
  FactsReach,
  JudgeBuddyModelOp,
  ListOwnConnectionIdsOp,
  OwnedCredentialProvider,
  ReleaseBuddyRoleOp,
  ResolveChatCapabilityParams,
  ResolveTaskParams,
  RuleOwnedBy,
  TaskAvailabilityOp,
} from "./owner-ops.ts";
export { FACTS_REACHES } from "./owner-ops.ts";
export * from "./policy.ts";
export * from "./pricing.ts";
export * from "./prompt-cache.ts";
export * from "./provider-id.ts";
export * from "./provider-schema.ts";
export * from "./providers.ts";
export * from "./resolved.ts";
export * from "./route-key.ts";
export * from "./server-fact.ts";
export * from "./structured-shape.ts";
export * from "./tasks.ts";
export * from "./tokenize.ts";
export * from "./uncomposable.ts";
export * from "./usage.ts";
export * from "./warnings.ts";
export * from "./wire-limits.ts";
export * from "./wire-subset.ts";
export * from "./wires.ts";
