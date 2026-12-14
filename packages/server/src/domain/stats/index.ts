// Front door for stats reads, the caller-scoped reconcile and workload composition: the aggregator over the spend
// ledger. It holds the fold, the rebuild from canon, canon retirement and admission, the census and the retained-chat
// settle, and fills chat's and character's canon-accounting ports with them.
// Cross-boundary shapes and pure tally primitives stay in their canonical contracts and kit homes.

export type { StatsCanonWiring } from "./contract/canon-wiring.ts";
export type { StatsService, StatsWorkloadDeps } from "./contract/service.ts";
export { createResolveRetainedChatAccountingScope, createResolveRetainedChatRebase } from "./persistence/retained-chat-accounting.ts";
// `reconcileOwnersMissingTimeline` rebuilds every owner's timeline, so it takes `BootDatabaseHandle`, which only boot mints (D335).
export { createRebuildStatsFromCanon, createStatsCanonWiring, createStatsService, reconcileOwnersMissingTimeline, reconcileStats } from "./service.ts";
export { embeddingCallRowSchema, statsEmbeddingCallsInputSchema } from "./substrate/index.ts";
export { createStatsWorkloadContributions } from "./workload-contributions.ts";
