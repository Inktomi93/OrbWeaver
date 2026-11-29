// `@orb/contracts/workloads` — the front door for the workload wire contracts. Split by concern (D15's
// directory-module law: internals flat, this index re-exports, consumer-invisible):
//   • axes.ts         — the canonical KIND/MODE/STATUS/CADENCE tuples `@orb/db` derives its enum
//                       columns + CHECKs from (D34), the per-kind mode policy, and the admission-key
//                       sentinel (the lock partition is a free-form KEY, not an axis — see below)
//   • events.ts       — the lifecycle EVENT union + its failure shape: what the `workloads` room delivers on
//                       the multiplexed socket, which is why it is a wire contract and not a
//                       domain-internal one
//   • params.ts       — the per-kind params schemas + `WorkloadParamsByKind` + the `start` wire input
//   • result.ts       — the per-kind terminal result shapes + `WorkloadResultByKind`
//   • execution.ts    — the DOM-free half of the contribution seam: the lane + resume axes, the progress
//                       snapshot, and the per-dispatch run context (the `WorkloadContribution` interface
//                       itself needs `AbortSignal` and homes at `domain/workloads/contract/contribution.ts`)
//
// `axes.ts` is the root of the directory-module: its siblings import it, it imports none of them.

export type { WorkloadRunAccountRefusalCode } from "./admission.ts";
export {
  requireWorkloadFunder,
  WORKLOAD_ASKER_NOT_OWNER,
  WORKLOAD_NOT_ADMISSIBLE,
  WORKLOAD_OWNER_ONLY_REFUSAL,
  WORKLOAD_RESULT_INVALID,
  WORKLOAD_RESULT_INVALID_REASON,
  WORKLOAD_RUN_ACCOUNT_DISABLED,
  WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL,
  WORKLOAD_RUN_ACCOUNT_NOT_OWNER,
  WORKLOAD_RUN_ACCOUNT_REFUSAL,
  WORKLOAD_RUN_ACCOUNT_REFUSAL_CODES,
  WORKLOAD_RUN_ACCOUNT_REFUSAL_SENTENCES,
  WORKLOAD_UNFUNDED,
} from "./admission.ts";
export type { ActiveWorkloadRow, IndexSource, ScheduleCadence, WireWorkloadKind, WorkloadKind, WorkloadMode, WorkloadStatus } from "./axes.ts";
export {
  ACTIVE_WORKLOAD_STATUSES,
  BUDDY_BUILD_WORKLOAD_KIND,
  CADENCE_INTERVAL_MS,
  DEFAULT_ADMISSION_KEY,
  EMBEDDER_REBUILD_KINDS,
  INDEX_SOURCES,
  OPERATOR_TREE_WORKLOAD_KIND,
  REBUILD_ADMISSION_KEY_SUFFIX,
  ROUTE_STARTED_WORKLOAD_KIND,
  SCHEDULE_CADENCES,
  scheduleCadenceSchema,
  WORKLOAD_KIND_MODES,
  WORKLOAD_KINDS,
  WORKLOAD_MODES,
  WORKLOAD_STATUSES,
  workloadModeSchema,
} from "./axes.ts";
export type { WorkloadError, WorkloadEvent } from "./events.ts";
export type {
  EveryOwnerEstimate,
  EveryOwnerRun,
  ListCorpusOwners,
  ReportProgress,
  WorkloadEstimateScope,
  WorkloadLane,
  WorkloadProgress,
  WorkloadResumePolicy,
  WorkloadRunContext,
  WorkloadRunScope,
} from "./execution.ts";
export { WORKLOAD_LANES } from "./execution.ts";
export type { StartWorkloadOp, StartWorkloadParams, TargetSnapshotOp } from "./owner-ops.ts";
export type { StartWorkloadInput, WorkloadParamsByKind } from "./params.ts";
export {
  asStartWorkloadInput,
  assetsRebuildIndexWorkloadParams,
  BUDDY_BUILD_TOKEN_CAP_DEFAULT,
  BUDDY_BUILD_USD_CAP_DEFAULT,
  buddyBuildWorkloadParams,
  databankIngestWorkloadParams,
  databankReindexWorkloadParams,
  emptyWorkloadParams,
  importBundleWorkloadParams,
  importStWorkloadParams,
  indexWorkloadParams,
  maintenanceWorkloadParams,
  readsOperatorTree,
  startWorkloadEnvelope,
  WORKLOAD_LIST_MAX_LIMIT,
  wireStartWorkloadEnvelope,
} from "./params.ts";
export type {
  BuddyBuildResult,
  BuddyBuildSpend,
  BuddyFailedCheck,
  BundleImportWorkloadResult,
  DeferredResult,
  ImportTokenUsageBackfillResult,
  MaintenanceResult,
  WorkloadResultByKind,
} from "./result.ts";
export {
  type CancelWorkloadResult,
  cancelWorkloadResultSchema,
  type ModelCallBound,
  type ModelCallCount,
  type ModelCallEstimate,
  modelCallEstimateSchema,
  type PriorStageCount,
  type WorkloadRef,
  type WorkloadRowAnyKind,
  type WorkloadRunnableRow,
  type WorkloadScheduleRef,
  type WorkloadScheduleView,
  workloadListInputSchema,
  workloadRefSchema,
  workloadResultSchemaOf,
  workloadRowAnyKindSchema,
  workloadRowBaseSchema,
  workloadScheduleListInputSchema,
  workloadScheduleListItemSchema,
  workloadScheduleRefSchema,
  workloadScheduleViewSchema,
} from "./views.ts";
