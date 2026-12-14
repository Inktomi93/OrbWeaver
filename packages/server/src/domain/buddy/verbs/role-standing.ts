// op: buddyRoleStanding — whether a user's familiar can hold the buddy role right now, read fresh per call because each
// of D60's switches can turn off between a bind and the next resolve. The connection domain asks it through its own
// `buddyRoleStanding` op; the composition root only binds this to it.

import type { UserId } from "@orb/kit/ids";
import type { BuddyRoleStanding } from "#src/ports/connection.ts";
import type { BuddyContext } from "../contract/service.ts";

export function createBuddyRoleStanding(
  ctx: Pick<BuddyContext, "getEffectiveConfig" | "findAgentPrincipal" | "resolveUserEnabled">,
): (userId: UserId) => Promise<BuddyRoleStanding> {
  return async (userId) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      return "disabled";
    }
    const agentUserId = await ctx.findAgentPrincipal(userId);
    if (agentUserId === null) {
      return "not-hatched";
    }
    return (await ctx.resolveUserEnabled(agentUserId)) ? "ready" : "off";
  };
}
