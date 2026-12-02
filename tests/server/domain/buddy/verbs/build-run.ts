// A buddy build through the buddy's own send door, run to its end by the harness's one-shot workload driver, so a case
// decides when a queued build runs. The root must be built with `startJobs: false`.
import type { Principal } from "@orb/contracts/identity";
import type { BuddyBuildResult, WorkloadRowAnyKind } from "@orb/contracts/workloads";
import type { WorkloadId } from "@orb/kit/ids";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { WORKLOAD_DEADLINE_MS } from "@orb/testkit/node/composed";
import type { CompactionSummary } from "#server/domain/buddy/substrate/prompt.ts";

type SendInput = Omit<Parameters<ServerTestHarness["services"]["buddy"]["send"]>[0], "principal">;

/** Run an admitted row now and read it back as its owner sees it. */
export async function runQueued(root: ServerTestHarness, principal: Principal, id: WorkloadId, signal?: AbortSignal): Promise<WorkloadRowAnyKind> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(id, signal ?? AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  return await root.services.workloads.get({ caller: principal, id });
}

/** Send through the door and run the build it queued. */
export async function runBuild(root: ServerTestHarness, principal: Principal, input: SendInput): Promise<WorkloadRowAnyKind> {
  const { id } = await root.services.buddy.send({ principal, ...input });
  return await runQueued(root, principal, id);
}

/** Send through the door and start the build without waiting for its end: a question holds the turn until it is
 *  answered, so the case answers through `buddy.send` and awaits `ran` then (D370). */
export async function startBuild(
  root: ServerTestHarness,
  principal: Principal,
  input: SendInput,
): Promise<{ readonly id: WorkloadId; readonly ran: Promise<WorkloadRowAnyKind> }> {
  const { id } = await root.services.buddy.send({ principal, ...input });
  return { id, ran: runQueued(root, principal, id) };
}

/** The result of a build that succeeded; any other end is the case's failure, with the row's own error. */
export function builtResult(row: WorkloadRowAnyKind): BuddyBuildResult {
  if (row.kind !== "buddy-build" || row.poison || row.status !== "succeeded" || row.result === null) {
    throw new Error(`the build did not succeed: ${row.status}${row.error === null ? "" : `: ${row.error}`}`);
  }
  return row.result;
}

/** A compaction summary the schema admits: every list empty and the given next step. */
export function compactionSummaryOf(nextStep: string): CompactionSummary {
  return { decisions: [], ruledOut: [], rulings: [], provingState: [], acceptance: [], openQuestions: [], nextStep };
}
