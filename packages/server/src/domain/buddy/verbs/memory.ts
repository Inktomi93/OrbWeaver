// verbs: listMemories, keepMemory, forgetMemory and setMemoryOn — the user's consent over what the buddy remembers.
//
// CONSENT: a build writes its digest only while the user has memory on, and every digest waits until the user keeps
// it. Recall and the preamble read kept rows only; `listMemories` is the one door that shows a waiting one. Keeping
// the last waiting child of a block writes that block's consolidation over the kept children, charged like any model
// call; forgetting removes every memory that overlaps the forgotten one, up and down the tiers.
//
// THE WORKSPACE LIMIT (D364): a consolidation is a model call in the session, so it draws on the limit and is checked
// against it first. A keep that would consolidate at the limit is refused before anything is written, because the
// user is there to raise it; a consolidation above the one a keep wrote is not run at the limit. The build's digest
// meets the same limit in the loop.

import type { BuddyMemoryView } from "@orb/contracts/buddy";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId } from "@orb/kit/ids";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyMemoryParams, ListBuddySessionsParams, SetBuddyMemoryOnParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { recordCompanionEvent, writeMemoryOn } from "../persistence/companion.ts";
import { workspaceBudget } from "../persistence/limits.ts";
import type { MemoryKey, MemoryRow } from "../persistence/memories.ts";
import { forgetMemoryRows, insertMemory, keepMemoryRow, selectKeptMemories, selectMemories } from "../persistence/memories.ts";
import { recordMemoryCall } from "../persistence/memory-calls.ts";
import { chargeSpend } from "../persistence/spend.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import type { BuddyConnection } from "../substrate/connection.ts";
import { loopConnection } from "../substrate/connection.ts";
import { limitStopOf } from "../substrate/limits.ts";
import { childrenOf, parentOf, writeMemoryText } from "../substrate/memory.ts";

type Place = Omit<MemoryKey, "branchId">;

interface MemoryScope {
  readonly owner: WorkspaceOwner;
  readonly branchId: BuddyBranchId;
}

async function atLimit(ctx: BuddyContext, scope: MemoryScope, resolved: BuddyConnection): Promise<boolean> {
  return limitStopOf(await workspaceBudget(ctx.buddyDb, scope.owner.ownerUserId, scope.branchId, resolved.provider.metered), 0) === "reached";
}

// The kept children of `parent` when every one is kept and the parent is not yet written: the block is ready to
// consolidate. Otherwise `undefined`.
function readyBlock(kept: readonly MemoryRow[], parent: Place): readonly MemoryRow[] | undefined {
  if (kept.some((row) => row.tier === parent.tier && row.blockIdx === parent.blockIdx)) {
    return undefined;
  }
  const children = childrenOf(parent).map((child) => kept.find((row) => row.tier === child.tier && row.blockIdx === child.blockIdx));
  return children.every((child) => child !== undefined) ? children : undefined;
}

// Consolidate from `start` up, while each block is ready and the workspace has room, to the top tier.
async function consolidateFrom(ctx: BuddyContext, scope: MemoryScope, resolved: BuddyConnection, start: Place): Promise<void> {
  for (let parent: Place | null = start; parent !== null; parent = parentOf(parent)) {
    const children = readyBlock(await selectKeptMemories(ctx.buddyDb, scope.owner.ownerUserId, scope.branchId), parent);
    if (children === undefined || (await atLimit(ctx, scope, resolved))) {
      return;
    }
    const key: MemoryKey = { branchId: scope.branchId, ...parent };
    const source = children.map((child) => child.text).join("\n\n");
    const { text, usage } = await writeMemoryText(ctx, { resolved, kind: "consolidation", source, signal: new AbortController().signal });
    await chargeSpend(ctx, scope.owner.ownerUserId, usage, resolved.provider.metered);
    await recordMemoryCall(ctx.buddyDb, scope.owner, { key, usage, at: ctx.now() });
    await insertMemory(ctx.buddyDb, scope.owner, { ...key, text, keptAt: ctx.now(), at: ctx.now() });
  }
}

export function createMemoryVerbs(ctx: BuddyContext): Pick<BuddyService, "listMemories" | "keepMemory" | "forgetMemory" | "setMemoryOn"> {
  return {
    listMemories: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyMemoryView[]> => {
      await requireCallerAgent(ctx, principal.userId);
      return (await selectMemories(ctx.buddyDb, principal.userId)).map((row) => ({
        sessionId: row.branchId,
        tier: row.tier,
        blockIdx: row.blockIdx,
        text: row.text,
        kept: row.keptAt !== null,
        createdAt: row.createdAt,
      }));
    },
    keepMemory: async ({ principal, sessionId, tier, blockIdx }: BuddyMemoryParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      const scope: MemoryScope = { owner: { ownerUserId: principal.userId, agentUserId }, branchId: sessionId };
      const key: MemoryKey = { branchId: sessionId, tier, blockIdx };
      const parent = parentOf(key);
      // Whether this keep completes its block, read before the keep: then a consolidation follows, and it must fit.
      const waiting = (await selectMemories(ctx.buddyDb, principal.userId)).find(
        (row) => row.branchId === sessionId && row.tier === tier && row.blockIdx === blockIdx && row.keptAt === null,
      );
      const kept = await selectKeptMemories(ctx.buddyDb, principal.userId, sessionId);
      const completes = waiting !== undefined && parent !== null && readyBlock([...kept, waiting], parent) !== undefined;
      const resolved = completes ? await loopConnection(ctx, principal, new AbortController().signal) : undefined;
      if (resolved !== undefined && (await atLimit(ctx, scope, resolved))) {
        throw new DomainOperationError(BUDDY_OP_CODES.limitReached, "this workspace has reached its limit; raise the limit to go on");
      }
      if (!(await keepMemoryRow(ctx.buddyDb, principal.userId, key, ctx.now()))) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
      await recordCompanionEvent(ctx.db, agentUserId, "memory-kept", ctx.now());
      if (resolved !== undefined && parent !== null) {
        await consolidateFrom(ctx, scope, resolved, parent);
      }
    },
    forgetMemory: async ({ principal, sessionId, tier, blockIdx }: BuddyMemoryParams): Promise<void> => {
      await requireCallerAgent(ctx, principal.userId);
      if ((await forgetMemoryRows(ctx.buddyDb, principal.userId, { branchId: sessionId, tier, blockIdx })) === 0) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
    },
    setMemoryOn: async ({ principal, on }: SetBuddyMemoryOnParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      await writeMemoryOn(ctx.db, agentUserId, on);
    },
  };
}
