/** Why a run that only the box owner may reach was refused to the person asking. */
export const WORKLOAD_OWNER_ONLY_REFUSAL = "Only the box owner can run this job.";

/** {@link WORKLOAD_RESULT_INVALID}'s sentence. A stored run shows it as the failed row's reason. */
export const WORKLOAD_RESULT_INVALID_REASON = "This job finished, but its result is not one this build can store.";

/** Why a workload start or schedule was refused: params that fail their kind's schema, a mode the kind does not run, a
 *  bulk run with no target owner, a schedule with no owner, or a progress event with no workload id. */
export const WORKLOAD_REFUSAL_CODE = {
  bulkTargetRequired: "bulk_target_required",
  eventNoId: "workload_event_no_id",
  invalidParams: "invalid_params",
  ownerRequired: "owner_required",
  unsupportedMode: "unsupported_mode",
} as const;
