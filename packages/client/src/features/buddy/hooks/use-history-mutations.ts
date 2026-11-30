// The Changes view's write (D365): a restore adds a version to the session, so everything the familiar shows of the session reconciles.

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createEntityMutation } from "#data";
import { trpcErrorMessage } from "#lib";
import { HISTORY_RESTORE_FAILED } from "../lib/history-copy.ts";

/** Return a session's files to an earlier version, as a new version on top. The server's own refusal, such as a build still running, is what the toast says. */
export const useRestoreBuddySnapshot = createEntityMutation<inferInput<Trpc["buddy"]["restoreSnapshot"]>, inferOutput<Trpc["buddy"]["restoreSnapshot"]>>({
  options: (trpc) => trpc.buddy.restoreSnapshot.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: (error) => trpcErrorMessage(error) ?? HISTORY_RESTORE_FAILED,
});
