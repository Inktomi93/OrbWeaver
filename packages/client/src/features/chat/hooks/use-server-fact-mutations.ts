import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { connectionWriteReads, createEntityMutation } from "#data";
import { SERVER_FIX_FAILED_TOAST } from "../lib/server-fact-copy.ts";

/** Save a refused server fact's fix on the connection, through `connection.applyServerFix`. */
export const useApplyServerFix = createEntityMutation<inferInput<Trpc["connection"]["applyServerFix"]>, inferOutput<Trpc["connection"]["applyServerFix"]>>({
  options: (trpc) => trpc.connection.applyServerFix.mutationOptions(),
  invalidates: connectionWriteReads,
  errorToast: () => SERVER_FIX_FAILED_TOAST,
});
