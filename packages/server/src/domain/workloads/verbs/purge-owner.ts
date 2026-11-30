// verb: purgeOwnerWorkloads — remove every row one owner holds of one kind, whatever its status. A domain that deletes
// what its user made calls it, so the rows it queued go with it (the buddy's delete, D362).

import type { PurgeOwnerWorkloadsOp } from "@orb/contracts/workloads";
import type { WorkloadServiceContext } from "../contract/service.ts";
import { deleteOwnerWorkloads } from "../persistence/queries.ts";

export function createPurgeOwnerWorkloads(ctx: WorkloadServiceContext): { readonly purgeOwnerWorkloads: PurgeOwnerWorkloadsOp } {
  return { purgeOwnerWorkloads: (ownerId, kind) => deleteOwnerWorkloads(ctx.db, ownerId, kind) };
}
