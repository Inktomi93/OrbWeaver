// Front door for stats reads, the caller-scoped reconcile and workload composition: the aggregator over the spend
// ledger, whose rebuild it runs through an injected op.
// Cross-boundary shapes and pure tally primitives stay in their canonical contracts and kit homes.

export type { StatsService, StatsWorkloadDeps } from "./contract/service.ts";
export { createStatsService } from "./service.ts";
export { createStatsWorkloadContributions } from "./workload-contributions.ts";
