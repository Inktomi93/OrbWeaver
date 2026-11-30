// The Den's fork, upstream merge and pet-drawing writes (D365), each a module-scope `createEntityMutation`. A fork adds a
// session; a merge moves a session's head, so everything the buddy shows of it reconciles; a drawn pet moves the companion.

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createEntityMutation } from "#data";
import { trpcErrorMessage } from "#lib";
import { CHANGE_PET_FAILED, DEN_FORK_FAILED, DEN_MERGE_FAILED, DRAW_PET_FAILED } from "../lib/fork-copy.ts";

// The buddy's refusals are the server's own sentences, so a toast forwards them and falls back only when the error is
// not one of ours.
function serverReason(fallback: string): (error: unknown) => string {
  return (error) => trpcErrorMessage(error) ?? fallback;
}

/** Start a session from a plugin: one of the caller's installs, or a shipped example. */
export const useForkBuddyPlugin = createEntityMutation<inferInput<Trpc["buddy"]["forkPlugin"]>, inferOutput<Trpc["buddy"]["forkPlugin"]>>({
  options: (trpc) => trpc.buddy.forkPlugin.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.listSessions.queryFilter()],
  errorToast: serverReason(DEN_FORK_FAILED),
});

/** Merge a fork's upstream into its session. An answer of `conflicts` wrote nothing; `merged` moved the session's head. */
export const useMergeBuddyUpstream = createEntityMutation<inferInput<Trpc["buddy"]["mergeUpstream"]>, inferOutput<Trpc["buddy"]["mergeUpstream"]>>({
  options: (trpc) => trpc.buddy.mergeUpstream.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: serverReason(DEN_MERGE_FAILED),
});

/** Dress the hatched buddy in a bundled creature or a sheet its owner drew. */
export const useSetBuddyPet = createEntityMutation<inferInput<Trpc["buddy"]["setPet"]>, inferOutput<Trpc["buddy"]["setPet"]>>({
  options: (trpc) => trpc.buddy.setPet.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(CHANGE_PET_FAILED),
});

/** Draw a pet on the caller's image model. A hatched buddy wears it at once. */
export const useDrawBuddyPet = createEntityMutation<inferInput<Trpc["buddy"]["drawPet"]>, inferOutput<Trpc["buddy"]["drawPet"]>>({
  options: (trpc) => trpc.buddy.drawPet.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter(), trpc.buddy.drawnPets.queryFilter()],
  errorToast: serverReason(DRAW_PET_FAILED),
});
