// The package door: the deliberate subset the app and its tests may name. It grows one port leg at a time; a name
// reaches it when a case needs it, never because a file happened to move.
export { ProviderError } from "./contract/errors.ts";
export type { GeneratedImage } from "./contract/generation.ts";
export type { ResolvedReasoning } from "./contract/resolve.ts";
export type { InferenceDeps } from "./contract/runtime.ts";
export { planStructuredFor } from "./plan/structured.ts";
