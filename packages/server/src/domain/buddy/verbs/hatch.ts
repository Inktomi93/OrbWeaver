// verbs: hatch, setOn and status — the user's opt-in (D60), their toggle, and whether they hold a buddy they can use (D362). Mints the caller's buddy principal through the injected sessions op, or
// keeps the one they already have. The instance switch is checked first, so a hatch while it is off writes nothing.

import { DomainForbiddenError, DomainOperationError } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { HatchBuddyParams, ListBuddySessionsParams, SetBuddyOnParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";

export function createHatch(ctx: BuddyContext): BuddyService["hatch"] {
  return async ({ principal }: HatchBuddyParams) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
    }
    // A request Principal is an enabled human, so a refusal here is a caller disabled mid-request.
    if ((await ctx.provisionAgentPrincipal(principal.userId)) === null) {
      throw new DomainForbiddenError("only an enabled account can hatch a buddy");
    }
  };
}

export function createSetOn(ctx: BuddyContext): BuddyService["setOn"] {
  return async ({ principal, on }: SetBuddyOnParams) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
    }
    if ((await ctx.setAgentPrincipalEnabled(principal.userId, on)) === null) {
      throw new DomainOperationError(BUDDY_OP_CODES.notHatched, "hatch your buddy first");
    }
  };
}

export function createStatus(ctx: BuddyContext): BuddyService["status"] {
  return async ({ principal }: ListBuddySessionsParams) => {
    const agentUserId = await ctx.findAgentPrincipal(principal.userId);
    return {
      hatched: ctx.getEffectiveConfig().buddyEnabled && agentUserId !== null,
      on: agentUserId !== null && (await ctx.resolveUserEnabled(agentUserId)),
    };
  };
}
