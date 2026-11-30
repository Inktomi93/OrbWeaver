// verbs: hatch, hatchModels, setOn and status — the user's opt-in (D60), the models its form may pick, their toggle, whether they hold a buddy they can use (D362), and what it is doing. Mints the caller's buddy principal through the injected sessions op, or
// keeps the one they already have, then stores the form's grants and binds its model to the buddy role. The instance
// switch and the model are judged first, so a hatch that either refuses writes nothing; a grant write or a bind that
// fails after the buddy is made takes a buddy this hatch made back with it.

import { BUDDY_OWN_PET_PACK } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { HatchBuddyParams, ListBuddySessionsParams, SetBuddyOnParams } from "../contract/params.ts";
import type { BuddyActivity, BuddyContext, BuddyService } from "../contract/service.ts";
import { holdsOpenBuild } from "../persistence/builds.ts";
import type { CompanionRow } from "../persistence/companion.ts";
import { insertCompanion, selectCompanion, writeSoul } from "../persistence/companion.ts";
import { replaceAgentGrants } from "../persistence/grants.ts";
import { sessionAsks } from "../persistence/loop.ts";
import { chargeSpend } from "../persistence/spend.ts";
import { selectSessions } from "../persistence/workspace.ts";
import { asleepAt, hatchedCompanion } from "../substrate/companion.ts";
import { loopConnection } from "../substrate/connection.ts";
import { askSoul } from "../substrate/soul.ts";
import type { LiveRuns } from "./agent-tools.ts";

export function createHatch(ctx: BuddyContext): BuddyService["hatch"] {
  return async ({ principal, form }: HatchBuddyParams) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
    }
    // A buddy is born with a model that can drive its loop. The binding write's own judge refuses before anything is
    // provisioned, in the connection's words: a foreign or missing row, a model that cannot serve the role (tool calls
    // included) or a row that refuses background work.
    await ctx.judgeBuddyModel(principal, form.connectionId);
    const companion = hatchedCompanion(form);
    const { pet } = companion;
    // A made-your-own sheet must be the caller's own image; another user's asset reads as one that does not exist.
    if (pet.pack === BUDDY_OWN_PET_PACK && !(await ctx.ownsImageAsset(principal.userId, pet.sheetAssetId))) {
      throw new DomainNotFoundError(notFoundIdRef("asset", pet.sheetAssetId));
    }
    const held = await ctx.findAgentPrincipal(principal.userId);
    // A request Principal is an enabled human, so a refusal here is a caller disabled mid-request.
    const agentUserId = await ctx.provisionAgentPrincipal(principal.userId);
    if (agentUserId === null) {
      throw new DomainForbiddenError("only an enabled account can hatch a buddy");
    }
    const at = ctx.now();
    await insertCompanion(ctx.db, { agentUserId, ...companion, at });
    try {
      // The grants go before the bind: a failed grant write then has no binding to undo.
      await replaceAgentGrants(ctx.db, agentUserId, new Set(form.grants), at);
      await ctx.bindBuddyRole(principal, form.connectionId);
    } catch (err) {
      // The grant write can fail, and the row can go between the judge and the bind. A buddy this hatch made goes with
      // it, its companion and grants by the cascade, so a refused hatch leaves no footprint; a buddy the user already
      // held stays.
      if (held === null) {
        await ctx.deleteAgentPrincipal(principal.userId);
      }
      throw err;
    }
    // A soul is the first hatch's alone: a later hatch keeps the companion, its soul included.
    if (form.soul === true && held === null) {
      await hatchSoul(ctx, principal, agentUserId, companion);
    }
  };
}

// The judge's refusals that still name a model for the buddy role: the user can turn background work on.
const PICKABLE_REFUSALS: readonly string[] = [CONNECTION_OP_CODES.backgroundRefused];
// The judge's refusals that rule a row out: a model that cannot serve the role, or a row gone since the list was read.
const UNPICKABLE_REFUSALS: readonly string[] = [CONNECTION_OP_CODES.taskUnservable, CONNECTION_OP_CODES.notFound];

export function createHatchModels(ctx: BuddyContext): BuddyService["hatchModels"] {
  return async ({ principal }: ListBuddySessionsParams) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
    }
    const judged = await Promise.all(
      (await ctx.listOwnConnectionIds(principal)).map(async (connectionId): Promise<UserConnectionId | null> => {
        try {
          await ctx.judgeBuddyModel(principal, connectionId);
          return connectionId;
        } catch (err) {
          if (err instanceof DomainOperationError && PICKABLE_REFUSALS.includes(err.code)) {
            return connectionId;
          }
          if (err instanceof DomainOperationError && UNPICKABLE_REFUSALS.includes(err.code)) {
            return null;
          }
          throw err;
        }
      }),
    );
    return judged.filter((connectionId) => connectionId !== null);
  };
}

// The buddy's model writes its soul over the canned one the hatch stored, on the connection the hatch just bound. What
// the request spent is charged whether or not a soul came back; no soul leaves the canned one.
async function hatchSoul(ctx: BuddyContext, principal: Principal, agentUserId: UserId, companion: Pick<CompanionRow, "temperament" | "stats">): Promise<void> {
  const signal = new AbortController().signal;
  const resolved = await loopConnection(ctx, principal, signal);
  const answer = await askSoul(ctx, { resolved, companion, signal });
  await chargeSpend(ctx, principal.userId, answer.usage, resolved.provider.metered);
  if (answer.soul !== undefined) {
    await writeSoul(ctx.db, agentUserId, answer.soul);
  }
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
