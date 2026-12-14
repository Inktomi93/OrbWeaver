import type { WorkloadRunAccountRefusalCode } from "@orb/contracts/workloads";
import {
  WORKLOAD_RUN_ACCOUNT_DISABLED,
  WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL,
  WORKLOAD_RUN_ACCOUNT_NOT_OWNER,
  WORKLOAD_RUN_ACCOUNT_REFUSAL,
} from "@orb/contracts/workloads";

/** Each run-account refusal's sentence, the one a client shows for its code. */
export const WORKLOAD_RUN_ACCOUNT_REFUSAL_SENTENCES: Readonly<Record<WorkloadRunAccountRefusalCode, string>> = {
  [WORKLOAD_RUN_ACCOUNT_NOT_OWNER]: WORKLOAD_RUN_ACCOUNT_REFUSAL,
  [WORKLOAD_RUN_ACCOUNT_DISABLED]: WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL,
};
