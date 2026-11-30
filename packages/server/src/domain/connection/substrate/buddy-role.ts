// The buddy role's visibility (D362): until a user hatches a buddy while the instance switch is on, no read or write of
// this domain names the buddy task for them, so they see no buddy row and hold no buddy binding.

import type { Task } from "@orb/contracts/inference";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import type { ConnectionContext } from "../contract/service.ts";

/** `tasks` without the buddy task unless `userId` holds the buddy role now. */
export async function tasksShownTo<T extends Task>(
  ctx: Pick<ConnectionContext, "buddyRoleStanding">,
  userId: UserId,
  tasks: readonly T[],
): Promise<readonly T[]> {
  if (!tasks.some((task) => task === BUDDY_TASK) || (await ctx.buddyRoleStanding(userId)) === "ready") {
    return tasks;
  }
  return tasks.filter((task) => task !== BUDDY_TASK);
}
