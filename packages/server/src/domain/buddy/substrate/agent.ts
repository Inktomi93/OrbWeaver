// domain/buddy/substrate/agent — the caller's buddy, and the standing `canAgent` decides over.
//
// SECURITY: the standing is read fresh for every decision and never cached across one, because each of D60's three
// switches can turn off while a run is in flight, and the next host command must meet it.

import type { AgentStanding } from "@orb/contracts/identity";
import { admitFunder } from "@orb/contracts/identity";
import { DomainOperationError } from "@orb/kit/errors";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyContext } from "../contract/service.ts";

/** The caller's own agent principal, while the instance switch and the user's own toggle are on; no path here names
 *  another user's. */
export async function requireCallerAgent(ctx: BuddyContext, ownerUserId: UserId): Promise<UserId> {
  if (!ctx.getEffectiveConfig().buddyEnabled) {
    throw new DomainOperationError(BUDDY_OP_CODES.disabled, BUDDY_MESSAGES.instanceOff);
  }
  const agentUserId = await ctx.findAgentPrincipal(ownerUserId);
  if (agentUserId === null) {
    // The find answers null for a disabled owner too, so the owner's own switch names that reason.
    if (!(await ctx.resolveUserEnabled(ownerUserId))) {
      throw new DomainOperationError(BUDDY_OP_CODES.accountDisabled, BUDDY_MESSAGES.accountDisabled);
    }
    throw new DomainOperationError(BUDDY_OP_CODES.notHatched, "hatch your familiar first");
  }
  if (!(await ctx.resolveUserEnabled(agentUserId))) {
    throw new DomainOperationError(BUDDY_OP_CODES.off, BUDDY_MESSAGES.off);
  }
  return agentUserId;
}

/** The owner as the funder of their familiar's model call, read fresh: a disabled account stands as a departed one. */
export async function admitOwnerFunder(ctx: Pick<BuddyContext, "resolveUserEnabled">, ownerUserId: UserId): Promise<AdmittedFunder> {
  const funder = await admitFunder(ctx.resolveUserEnabled, ownerUserId);
  if (funder === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.accountDisabled, BUDDY_MESSAGES.accountDisabled);
  }
  return funder;
}

/** The standing for one decision; `grants` is the agent's stored set, read by the caller at the same moment. */
export async function readAgentStanding(
  ctx: BuddyContext,
  agentUserId: UserId,
  ownerUserId: UserId,
  grants: Promise<AgentStanding["grants"]>,
): Promise<AgentStanding> {
  const [agentEnabled, ownerEnabled, granted] = await Promise.all([ctx.resolveUserEnabled(agentUserId), ctx.resolveUserEnabled(ownerUserId), grants]);
  return { agentEnabled, ownerEnabled, instanceEnabled: ctx.getEffectiveConfig().buddyEnabled, grants: granted };
}
