// The Den's writes (D362, D364), each a module-scope `createEntityMutation`. The buddy has no bus room, so every write
// reconciles the reads it moves; a running build's own freshness rides its workload room (`use-buddy-build-stream.ts`).

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createEntityMutation } from "#data";
import { trpcErrorMessage } from "#lib";
import {
  DEN_COMPACT_FAILED,
  DEN_HATCH_FAILED,
  DEN_NEW_SESSION_FAILED,
  DEN_SEND_FAILED,
  WORKSHOP_LIMIT_FAILED,
  WORKSHOP_STOP_FAILED,
} from "../lib/buddy-copy.ts";

// The buddy's refusals (the instance switch is off, the session is busy, a cap is out of range) are the server's own
// sentences, so a toast forwards them and falls back only when the error is not one of ours.
function serverReason(fallback: string): (error: unknown) => string {
  return (error) => trpcErrorMessage(error) ?? fallback;
}

/** Hatch the caller's buddy: from here on the Den, its settings and its notices show. */
export const useHatchBuddy = createEntityMutation<inferInput<Trpc["buddy"]["hatch"]>, inferOutput<Trpc["buddy"]["hatch"]>>({
  options: (trpc) => trpc.buddy.hatch.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: serverReason(DEN_HATCH_FAILED),
});

export const useStartBuddySession = createEntityMutation<inferInput<Trpc["buddy"]["startSession"]>, inferOutput<Trpc["buddy"]["startSession"]>>({
  options: (trpc) => trpc.buddy.startSession.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.listSessions.queryFilter()],
  errorToast: serverReason(DEN_NEW_SESSION_FAILED),
});

/** Send a message, or continue a stopped build with `text: null`: both start a build workload. */
export const useSendToBuddy = createEntityMutation<inferInput<Trpc["buddy"]["send"]>, inferOutput<Trpc["buddy"]["send"]>>({
  options: (trpc) => trpc.buddy.send.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter()],
  errorToast: serverReason(DEN_SEND_FAILED),
});

export const useCompactBuddySession = createEntityMutation<inferInput<Trpc["buddy"]["compact"]>, inferOutput<Trpc["buddy"]["compact"]>>({
  options: (trpc) => trpc.buddy.compact.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: serverReason(DEN_COMPACT_FAILED),
});

/** Set or clear a workspace's limit. A build waiting at the old limit resumes, so its workload row moves too. */
export const useSetBuddyLimit = createEntityMutation<inferInput<Trpc["buddy"]["setLimit"]>, inferOutput<Trpc["buddy"]["setLimit"]>>({
  options: (trpc) => trpc.buddy.setLimit.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter()],
  errorToast: serverReason(WORKSHOP_LIMIT_FAILED),
});

/** Stop the running build through the workload door, which owns cancel for every kind. */
export const useStopBuddyBuild = createEntityMutation<inferInput<Trpc["workloads"]["cancel"]>, inferOutput<Trpc["workloads"]["cancel"]>>({
  options: (trpc) => trpc.workloads.cancel.mutationOptions(),
  invalidates: (trpc) => [trpc.workloads.list.pathFilter()],
  errorToast: serverReason(WORKSHOP_STOP_FAILED),
});
