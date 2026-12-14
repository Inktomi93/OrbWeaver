// domain/connection — FRONT DOOR: the service, composition factories and consumed public contracts.
// Canonical inference wire shapes are imported directly from @orb/contracts/inference.

export type { LocalLightSeedPolicyDeps } from "./contract/local-light-policy.ts";
export {
  adminProviderCreateSchema,
  adminProviderViewSchema,
  capabilityExplanationSchema,
  connectionCapabilityViewSchema,
  connectionDraftCheckSchema,
  connectionRefSchema,
  TOKENIZE_WORD_CHARS_MAX,
  TOKENIZE_WORDS_MAX,
} from "./contract/results.ts";
export type {
  ConnectionAssemblyContext,
  ConnectionService,
  ConnectionWorkloadDeps,
} from "./contract/service.ts";
export { seedLocalLightConnections } from "./persistence/local-light-seed.ts";
export { createConnectionPorts } from "./persistence/ports.ts";
// Serves the `entry/boot` rehash step; connection owns the provider tables.
export { rehashProviderDefinitions } from "./persistence/provider-rows.ts";
// The agent-sdk prompt-cache lineage writes (D8), injected into the inference runtime at the composition root.
export { createSessionEntryWriter } from "./persistence/session-entries.ts";
export { createConnectionService } from "./service.ts";
export { serverFactDetail } from "./substrate/server-fact.ts";
export { uncomposableDetail } from "./substrate/uncomposable.ts";
export { createLocalLightUserSeed, seedLocalLightAccounts } from "./verbs/local-light-policy.ts";
export { createConnectionWorkloadContributions } from "./workload-contributions.ts";
