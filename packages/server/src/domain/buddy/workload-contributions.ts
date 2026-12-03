// domain/buddy — the buddy's own background work, raised as a `WorkloadContribution`: the `buddy-build` kind (D364).
//
// The queue gives a build its limits. The default admission key holds one active build per user. The kind declares no
// cross-kind exclusion: the singular lock is what serializes one owner's builds, and a build that holds its turn on a
// question (D370) must never queue another owner's build behind it. The `agent` lane runs two at once (its own named
// width) and keeps builds off anyone's interactive or sweep work. A build is re-runnable: a rerun finds the build it
// began and continues it.
//
// SECURITY: a build's params, progress and result are its owner's alone (`ownerPrivate`), so no admin reads, cancels or
// retries another user's build. The instance switch, not an admin's reach, is the control over a runaway build.

import type { BuddyBuildResult } from "@orb/contracts/workloads";
import { buddyBuildWorkloadParams } from "@orb/contracts/workloads";
import type { WorkloadContribution } from "#domain/workloads";
import type { BuddyBuildRunParams } from "./contract/params.ts";
import type { BuddyContext } from "./contract/service.ts";

interface BuddyWorkloadDeps {
  readonly runBuild: (run: BuddyBuildRunParams) => Promise<BuddyBuildResult>;
  readonly admitBuild: (ownerUserId: BuddyBuildRunParams["ownerUserId"] | null) => Promise<string | null>;
  /** The workload bus's live arm, the run's own row named by its id. */
  readonly emitStream: BuddyContext["emitWorkloadStream"];
}

export function createBuddyWorkloadContribution(deps: BuddyWorkloadDeps): WorkloadContribution<"buddy-build"> {
  return {
    kind: "buddy-build",
    params: buddyBuildWorkloadParams,
    lane: "agent",
    resume: "idempotent-restart",
    ownerPrivate: true,
    admit: async ({ ownerId }) => await deps.admitBuild(ownerId),
    // The kind runs singular only, so the acting user is the row's owner.
    run: async (ctx, params, report, signal) =>
      await deps.runBuild({
        workloadId: ctx.workloadId,
        ownerUserId: ctx.userId,
        params,
        report,
        signal,
        // The live arm is the run's own row, so the loop only ever names a delta.
        emitStream: (delta) => deps.emitStream(ctx.workloadId, delta),
      }),
  };
}
