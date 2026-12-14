import { DomainOperationError } from "@orb/kit/errors";
import type { AdmittedFunder } from "@orb/kit/ids";

/** The owning contribution refused admission before creating a workload row. */
export const WORKLOAD_NOT_ADMISSIBLE = "not_admissible";

/** The code that refusal carries on the wire (a forbidden answer's `data.reason`), so a client names it without reading
 *  the sentence. */
export const WORKLOAD_ASKER_NOT_OWNER = "asker_not_owner";

/** The coded refusal of an owner-only run whose account is not the box owner, whoever asks. A stored run, a schedule
 *  and a retry all meet it, and the client keys on this code, never on the message. */
export const WORKLOAD_RUN_ACCOUNT_NOT_OWNER = "run_account_not_owner";

/** {@link WORKLOAD_RUN_ACCOUNT_NOT_OWNER}'s sentence. A stored run shows it as the failed row's reason. */
export const WORKLOAD_RUN_ACCOUNT_REFUSAL = "This job runs for an account that is not the box owner, and only the box owner can run it.";

/** The coded refusal of a run whose account is disabled, whoever asks: a disabled account is treated exactly like a
 *  departed one, so its schedules admit nothing and its queued runs fail rather than spend on its connections. */
export const WORKLOAD_RUN_ACCOUNT_DISABLED = "run_account_disabled";

/** {@link WORKLOAD_RUN_ACCOUNT_DISABLED}'s sentence. A stored run shows it as the failed row's reason. */
export const WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL = "This job runs for an account that is disabled.";

/** The coded run-account refusals a schedule's tick can meet, which its list row names. */
export const WORKLOAD_RUN_ACCOUNT_REFUSAL_CODES = [WORKLOAD_RUN_ACCOUNT_NOT_OWNER, WORKLOAD_RUN_ACCOUNT_DISABLED] as const;
export type WorkloadRunAccountRefusalCode = (typeof WORKLOAD_RUN_ACCOUNT_REFUSAL_CODES)[number];

/** The coded failure of a run whose result its kind's schema refuses: the run ended, but this build cannot store what it
 *  produced, so the row fails instead of holding a result no read can publish. */
export const WORKLOAD_RESULT_INVALID = "result_invalid";

/** Missing admitted liability for a generative workload. */
export const WORKLOAD_UNFUNDED = "workload_unfunded";

/** Narrow persisted funding only when a workload requests generative model work. */
export function requireWorkloadFunder(funderUserId: AdmittedFunder | null): AdmittedFunder {
  if (funderUserId === null) {
    throw new DomainOperationError(WORKLOAD_UNFUNDED, "This run has no admitted model funder. Start a new run to authorize model work.");
  }
  return funderUserId;
}
