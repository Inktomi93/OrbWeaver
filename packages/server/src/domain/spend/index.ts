// FRONT DOOR: the spend ledger, the base-tier domain every producing domain writes through (the batched delta and
// spend writes), and the rollups' fold, canon retirement and rebuild from canon, which share one fold.

export type { SpendLedgerPortabilityService } from "./contract/portability.ts";
export { createResolveRetainedChatAccountingScope, createResolveRetainedChatRebase } from "./persistence/retained-chat-accounting.ts";
export { createRebuildStatsFromCanon, createSpendLedgerBackup } from "./service.ts";

// `reconcileOwnersMissingTimeline` rebuilds every owner's timeline, so it takes `BootDatabaseHandle`, which only boot mints (D335).
export { createStatsBatchWiring, reconcileOwnersMissingTimeline, reconcileStats } from "./write/wiring.ts";
