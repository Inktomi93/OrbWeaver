// domain/workloads — front door: the only legal external import. Runners are not exported (reached only
// via engine/dispatch internally). Kind/status tuples live in @orb/contracts/workloads, not here — and since
// SSE-1 S5 so do `WorkloadEvent`/`WorkloadError`: the lifecycle events ride the multiplexed socket to the
// browser, so they are a WIRE contract, and a reader takes them from `@orb/contracts/workloads` directly
// rather than through this door (the bus PRODUCER, `emitWorkloadEvent`, is still ours).

export type { AnyWorkloadContribution, WorkloadContribution, WorkloadContributions } from "./contract/contribution.ts";

export type { WorkloadProgressBus } from "./contract/progress-bus.ts";
export type { ScheduleTickAssemblyDeps } from "./contract/schedule.ts";
export type {
  ReapWorkloadsAssemblyArgs,
  WorkloadReapReason,
  WorkloadRunnerAssemblyDeps,
  WorkloadService,
  WorkloadServiceContext,
} from "./contract/service.ts";
export type { WorkloadReads } from "./contract/workload-row.ts";
export { createWorkloadProgressBus } from "./engine/progress-bus.ts";
// `reclaimInFlightOnBoot` disposes of every owner's in-flight rows, so it takes `BootDatabaseHandle`, which only boot mints (D335).
export {
  createNextRunnableWorkload,
  loadWorkload,
  reapOrphanedWorkloads,
  reclaimInFlightOnBoot,
  runWorkload,
  tickWorkloadSchedules,
} from "./engine/wiring.ts";
export { createWorkloadService } from "./service.ts";
export { asStartWorkloadInput, wireStartWorkloadEnvelope } from "./substrate/params.ts";
export { createReservedWorkloadContributions } from "./substrate/reserved-contributions.ts";
