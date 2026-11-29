// A running build's live tail: joins its `workloads` room while it is active. Each step reports progress (the tokens
// the build has spent), so a progress event refetches the session's transcript and the build log grows step by step; every
// other event is a state change, which refetches the workload row and the buddy's reads (the build may have left a
// proposal). Mounted only for an active build, so the room detaches when the build ends.

import type { StreamRoomRef } from "@orb/contracts/stream";
import type { BuddyBranchId, WorkloadId } from "@orb/kit/ids";
import { useState } from "react";
import { useBusRoom, useInvalidation, useTRPC } from "#data";

/** The build's spend so far, as its latest step reported it. */
export interface BuildProgress {
  readonly spent: number;
}

export function useBuddyBuildStream(workloadId: WorkloadId, sessionId: BuddyBranchId): BuildProgress | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const refetchAll = (): void => {
    invalidation.invalidateFilters([trpc.workloads.list.pathFilter(), trpc.buddy.pathFilter()]);
  };
  const room: Extract<StreamRoomRef, { channel: "workloads" }> = { channel: "workloads", workloadId };
  useBusRoom<"workloads">(room, {
    onEvent: ({ event }) => {
      if (event.type !== "progress") {
        refetchAll();
        return;
      }
      const { current } = event.progress;
      if (current !== undefined) {
        setProgress({ spent: current });
      }
      invalidation.invalidateFilters([
        trpc.buddy.transcript.queryFilter({ sessionId }),
        trpc.buddy.context.pathFilter(),
        trpc.buddy.budget.pathFilter(),
        trpc.buddy.sessionFiles.queryFilter({ sessionId }),
      ]);
    },
    onError: refetchAll,
    onSocketLive: refetchAll,
  });
  return progress;
}
