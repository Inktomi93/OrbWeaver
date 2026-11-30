// The draw-your-own hatch run's writes, each a module-scope `createEntityMutation`. Every step moves the run; a pack also
// adds a drawing and may dress the familiar.

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createEntityMutation } from "#data";
import { trpcErrorMessage } from "#lib";
import { HATCH_CANONICAL_FAILED, HATCH_DRAFT_FAILED, HATCH_PACK_FAILED, HATCH_ROW_FAILED, HATCH_START_FAILED } from "../lib/hatch-run-copy.ts";

// The run's refusals are the server's own sentences, so a toast forwards them and falls back only when the error is not
// one of ours.
function serverReason(fallback: string): (error: unknown) => string {
  return (error) => trpcErrorMessage(error) ?? fallback;
}

type Buddy = Trpc["buddy"];

export const useDraftHatchLock = createEntityMutation<inferInput<Buddy["draftHatchLock"]>, inferOutput<Buddy["draftHatchLock"]>>({
  options: (trpc) => trpc.buddy.draftHatchLock.mutationOptions(),
  invalidates: () => [],
  errorToast: serverReason(HATCH_DRAFT_FAILED),
});

export const useStartHatch = createEntityMutation<inferInput<Buddy["startHatch"]>, inferOutput<Buddy["startHatch"]>>({
  options: (trpc) => trpc.buddy.startHatch.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.hatchRun.queryFilter()],
  errorToast: serverReason(HATCH_START_FAILED),
});

export const useDrawHatchCanonical = createEntityMutation<inferInput<Buddy["drawHatchCanonical"]>, inferOutput<Buddy["drawHatchCanonical"]>>({
  options: (trpc) => trpc.buddy.drawHatchCanonical.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.hatchRun.queryFilter()],
  errorToast: serverReason(HATCH_CANONICAL_FAILED),
});

export const useApproveHatchCanonical = createEntityMutation<inferInput<Buddy["approveHatchCanonical"]>, inferOutput<Buddy["approveHatchCanonical"]>>({
  options: (trpc) => trpc.buddy.approveHatchCanonical.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.hatchRun.queryFilter()],
  errorToast: serverReason(HATCH_CANONICAL_FAILED),
});

export const useDrawHatchRow = createEntityMutation<inferInput<Buddy["drawHatchRow"]>, inferOutput<Buddy["drawHatchRow"]>>({
  options: (trpc) => trpc.buddy.drawHatchRow.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.hatchRun.queryFilter()],
  errorToast: serverReason(HATCH_ROW_FAILED),
});

export const useMirrorHatchRow = createEntityMutation<inferInput<Buddy["mirrorHatchRow"]>, inferOutput<Buddy["mirrorHatchRow"]>>({
  options: (trpc) => trpc.buddy.mirrorHatchRow.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.hatchRun.queryFilter()],
  errorToast: serverReason(HATCH_ROW_FAILED),
});

export const usePackHatch = createEntityMutation<inferInput<Buddy["packHatch"]>, inferOutput<Buddy["packHatch"]>>({
  options: (trpc) => trpc.buddy.packHatch.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.drawnPets.queryFilter(), trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(HATCH_PACK_FAILED),
});
