// verbs: hatch, setOn and status — the user's opt-in (D60), their toggle, and whether they hold a buddy they can use (D362). Mints the caller's buddy principal through the injected sessions op, or
// keeps the one they already have. The instance switch is checked first, so a hatch while it is off writes nothing.

import { BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { HatchBuddyParams, ListBuddySessionsParams, SetBuddyOnParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { insertCompanion } from "../persistence/companion.ts";
import { hatchedCompanion } from "../substrate/companion.ts";

export function createHatch(ctx: BuddyContext): BuddyService["hatch"] {
  return async ({ principal, form = {} }: HatchBuddyParams) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
    }
    const companion = hatchedCompanion(form);
    const { pet } = companion;
    // A made-your-own sheet must be the caller's own image; another user's asset reads as one that does not exist.
    if (pet.pack === BUDDY_OWN_PET_PACK && !(await ctx.ownsImageAsset(principal.userId, pet.sheetAssetId))) {
      throw new DomainNotFoundError(notFoundIdRef("asset", pet.sheetAssetId));
    }
    // A request Principal is an enabled human, so a refusal here is a caller disabled mid-request.
    const agentUserId = await ctx.provisionAgentPrincipal(principal.userId);
    if (agentUserId === null) {
      throw new DomainForbiddenError("only an enabled account can hatch a buddy");
    }
    await insertCompanion(ctx.db, { agentUserId, ...companion, at: ctx.now() });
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
    const enabled = ctx.getEffectiveConfig().buddyEnabled;
    return {
      enabled,
      hatched: enabled && agentUserId !== null,
      on: agentUserId !== null && (await ctx.resolveUserEnabled(agentUserId)),
    };
  };
}
