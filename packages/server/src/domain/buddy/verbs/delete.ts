// verbs: delete and sweepOrphans — remove what a buddy holds. No foreign key crosses into the buddy database (D363),
// so these two are the cascade's stand-in.
//
// ORDER: the agent principal goes first, then the user's build rows, then the workspace. Deleting the `users` row (its
// grants cascade with it) is the commit point: once it lands the buddy is gone, and nothing can act for it. A crash or
// a failed purge after that leaves orphan rows the boot sweep removes; it finds an orphan by its workspace rows, so
// those go last. The reverse order could leave a live buddy whose sessions were already purged, which is a loss the
// user never asked for. The role binding goes last; a crash before it leaves a binding the connection domain neither lists nor lets the user rebind until a new hatch.
//
// The drawings the user's hatch runs packed key on the user, not the principal, so nothing cascades them: the delete
// unlists them right after the principal, and removes the hatch run and its rows with them, so a deleted buddy leaves
// no footprint (D362). The sweeps cannot tell them from a later hatch's, so a crash between the principal and them
// leaves them behind.

import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { DeleteBuddyParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { deleteDrawnSheets, deleteHatchRun } from "../persistence/hatch.ts";
import { purgeWorkspaceRows, selectWorkspaceOwners } from "../persistence/workspace.ts";

export function createDeleteVerbs(ctx: BuddyContext): Pick<BuddyService, "delete" | "sweepOrphans"> {
  return {
    delete: async ({ principal }: DeleteBuddyParams): Promise<void> => {
      await ctx.deleteAgentPrincipal(principal.userId);
      await deleteDrawnSheets(ctx.db, principal.userId);
      await deleteHatchRun(ctx.db, principal.userId);
      await ctx.purgeOwnerWorkloads(principal.userId, BUDDY_BUILD_WORKLOAD_KIND);
      await purgeWorkspaceRows(ctx.buddyDb, { ownerUserId: principal.userId });
      await ctx.releaseBuddyRole(principal.userId);
    },
    sweepOrphans: async (): Promise<number> => {
      let purged = 0;
      for (const owner of await selectWorkspaceOwners(ctx.buddyDb)) {
        const [ownerRow, agentRow] = await Promise.all([ctx.loadUserById(owner.ownerUserId), ctx.loadUserById(owner.agentUserId)]);
        if (ownerRow === null || agentRow === null) {
          await ctx.purgeOwnerWorkloads(owner.ownerUserId, BUDDY_BUILD_WORKLOAD_KIND);
          await purgeWorkspaceRows(ctx.buddyDb, owner);
          purged += 1;
        }
      }
      return purged;
    },
  };
}
