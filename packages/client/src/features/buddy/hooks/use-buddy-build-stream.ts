// A running build's live tail: joins its `workloads` room while it is active. Each step reports progress (the tokens
// spent of the cap), so a progress event refetches the session's transcript and the build log grows step by step; every
// other event is a state change, which refetches the workload row and the buddy's reads (the build may have left a
// proposal). Mounted only for an active build, so the room detaches when the build ends.

import type { StreamRoomRef } from "@orb/contracts/stream";
import type { BuddyBranchId, WorkloadId } from "@orb/kit/ids";
import { useState } from "react";
import { useBusRoom, useInvalidation, useTRPC } from "#data";

/** The latest step's spend, as the build reported it. */
export interface BuildProgress {
  readonly spent: number;
  readonly cap: number;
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
      const { current, total } = event.progress;
      if (current !== undefined && total !== undefined) {
        setProgress({ spent: current, cap: total });
      }
      invalidation.invalidateFilters([trpc.buddy.transcript.queryFilter({ sessionId }), trpc.buddy.context.pathFilter()]);
    },
    onError: refetchAll,
    onSocketLive: refetchAll,
  });
  return progress;
}
