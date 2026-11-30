// verbs: hatch, setOn and status — the user's opt-in (D60), their toggle, whether they hold a buddy they can use (D362), and what it is doing. Mints the caller's buddy principal through the injected sessions op, or
// keeps the one they already have. The instance switch is checked first, so a hatch while it is off writes nothing.

import { BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { HatchBuddyParams, ListBuddySessionsParams, SetBuddyOnParams } from "../contract/params.ts";
import type { BuddyActivity, BuddyContext, BuddyService } from "../contract/service.ts";
import { holdsOpenBuild } from "../persistence/builds.ts";
import { insertCompanion, selectCompanion } from "../persistence/companion.ts";
import { sessionAsks } from "../persistence/loop.ts";
import { selectSessions } from "../persistence/workspace.ts";
import { asleepAt, hatchedCompanion } from "../substrate/companion.ts";
import type { LiveRuns } from "./agent-tools.ts";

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

// What the hatched buddy of `ownerUserId` is doing. A question outranks sleep: the rail shows what waits on the user.
async function activityOf(ctx: BuddyContext, runs: LiveRuns, ownerUserId: UserId, agentUserId: UserId): Promise<BuddyActivity> {
  const running = [...runs.values()].some((run) => run.owner.ownerUserId === ownerUserId) || (await holdsOpenBuild(ctx.buddyDb, ownerUserId));
  if (running) {
    return "working";
  }
  const sessions = await selectSessions(ctx.buddyDb, ownerUserId);
  const asks = await Promise.all(sessions.map((session) => sessionAsks(ctx.buddyDb, { ownerUserId, branchId: session.id })));
  if (asks.some(Boolean)) {
    return "asking";
  }
  const row = await selectCompanion(ctx.db, agentUserId);
  const asleep =
    row !== undefined &&
    asleepAt({
      running,
      lastActiveAt: row.lastSeenAt ?? row.hatchedAt,
      idleMinutes: await ctx.readIdleMinutes(ownerUserId),
      ceilingMinutes: ctx.getEffectiveConfig().buddyIdleCeilingMinutes,
      now: ctx.now(),
    });
  return asleep ? "asleep" : "idle";
}

export function createStatus(ctx: BuddyContext, runs: LiveRuns): BuddyService["status"] {
  return async ({ principal }: ListBuddySessionsParams) => {
    const agentUserId = await ctx.findAgentPrincipal(principal.userId);
    const enabled = ctx.getEffectiveConfig().buddyEnabled;
    const hatched = enabled && agentUserId !== null;
    return {
      enabled,
      hatched,
      on: agentUserId !== null && (await ctx.resolveUserEnabled(agentUserId)),
      activity: hatched ? await activityOf(ctx, runs, principal.userId, agentUserId) : "idle",
    };
  };
}
