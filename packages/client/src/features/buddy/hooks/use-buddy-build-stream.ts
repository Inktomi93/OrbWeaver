// A running build's live tail: joins its `workloads` room while it is active. Each step reports progress (the tokens the
// build has spent), so a progress event re-reads the session's transcript and the console grows step by step; every other
// lifecycle event is a state change, which refetches the workload row and the buddy's reads (the build may have left a
// proposal). A `stream` frame is a step's model output as it is generated (4437): it collects into the live tail the Den
// paints UNDER the stored transcript, and a lifecycle event stamped after that step's first delta clears the tail, because
// the step's own stored entry is what replaces it. Nothing about the tail is durable: the room's replay ring never records
// a stream frame, so a reconnecting client reads the run's progress instead, and the tail is only ever the step in flight.

import type { StreamRoomRef } from "@orb/contracts/stream";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import type { BuddyBranchId, WorkloadId } from "@orb/kit/ids";
import { useState } from "react";
import { useBusRoom, useInvalidation, useTRPC } from "#data";
import type { DenLiveTail } from "../lib/den-transcript.ts";
import { NO_LIVE_TAIL } from "../lib/den-transcript.ts";

type StreamFrameEvent = Extract<WorkloadEvent, { readonly type: "stream" }>;

// The tail plus the three stamps that decide whether a frame still belongs to it: the build it is collecting for, the
// newest lifecycle stamp applied (a delta older than it names a step the transcript already holds), and the first
// delta's stamp (a lifecycle event older than it precedes the step in flight and cannot replace the tail).
interface TailState {
  readonly workloadId: WorkloadId | null;
  readonly floor: number;
  readonly since: number;
  readonly tail: DenLiveTail;
}

const EMPTY: TailState = { workloadId: null, floor: 0, since: 0, tail: NO_LIVE_TAIL };

function emptyTail(tail: DenLiveTail): boolean {
  return tail.text === "" && tail.reasoning === "";
}

function appendDelta(state: TailState, workloadId: WorkloadId, event: StreamFrameEvent): TailState {
  const base: TailState = state.workloadId === workloadId ? state : { workloadId, floor: 0, since: 0, tail: NO_LIVE_TAIL };
  // A delta emitted before its step's progress drains after it (the engine fans deltas out through their own chain), and
  // the stored entry the client just re-read already carries that text: painting it would leave a stale fragment on screen.
  if (event.at < base.floor) {
    return state;
  }
  const { tail } = base;
  const next: DenLiveTail =
    event.delta.kind === "text"
      ? { text: tail.text + event.delta.text, reasoning: tail.reasoning }
      : { text: tail.text, reasoning: tail.reasoning + event.delta.text };
  return { workloadId, floor: base.floor, since: emptyTail(tail) ? event.at : base.since, tail: next };
}

// A lifecycle event clears the tail only when it is the step's own stored entry — stamped after the deltas it replaces.
// The room replays its ring at every re-attach, so the events before the step in flight come back too; they are older
// than its first delta and must leave the tail alone.
function applyLifecycle(state: TailState, workloadId: WorkloadId, at: number): TailState {
  if (state.workloadId !== workloadId) {
    return { workloadId, floor: at, since: 0, tail: NO_LIVE_TAIL };
  }
  const floor = Math.max(state.floor, at);
  return at < state.since ? { ...state, floor } : { workloadId, floor, since: 0, tail: NO_LIVE_TAIL };
}

/** The step being generated now: its reply text and its reasoning as the provider has delivered them. Empty whenever no
 *  step is in flight, and for a build that is not active. */
export function useBuddyBuildStream(workloadId: WorkloadId | null, sessionId: BuddyBranchId): DenLiveTail {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const [state, setState] = useState<TailState>(EMPTY);
  const refetchAll = (): void => {
    invalidation.invalidateFilters([trpc.workloads.list.pathFilter(), trpc.buddy.pathFilter()]);
  };
  const room: Extract<StreamRoomRef, { channel: "workloads" }> | null = workloadId === null ? null : { channel: "workloads", workloadId };
  useBusRoom<"workloads">(room, {
    onEvent: ({ event }) => {
      if (workloadId === null) {
        return;
      }
      if (event.type === "stream") {
        setState((previous) => appendDelta(previous, workloadId, event));
        return;
      }
      setState((previous) => applyLifecycle(previous, workloadId, event.at));
      if (event.type !== "progress") {
        refetchAll();
        return;
      }
      invalidation.invalidateFilters([
        trpc.buddy.transcript.queryFilter({ sessionId }),
        trpc.buddy.context.pathFilter(),
        trpc.buddy.budget.pathFilter(),
        trpc.buddy.sessionFiles.queryFilter({ sessionId }),
      ]);
    },
    onError: refetchAll,
    // The gap-heal edge: a step may have landed while the socket was down, and its `progress` event is replayed from the
    // room's ring on re-attach, which is what replaces the tail. Re-read what is stored alongside that replay.
    onSocketLive: refetchAll,
  });
  return state.workloadId === workloadId ? state.tail : NO_LIVE_TAIL;
}
