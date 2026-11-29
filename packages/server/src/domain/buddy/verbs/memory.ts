// verbs: listMemories, keepMemory, forgetMemory and setMemoryOn — the user's consent over what the buddy remembers.
//
// CONSENT: a build writes its digest only while the user has memory on, and every digest waits until the user keeps
// it. Recall and the preamble read kept rows only; `listMemories` is the one door that shows a waiting one. Keeping
// the last waiting child of a block writes that block's consolidation over the kept children, charged like any model
// call; forgetting removes every memory that overlaps the forgotten one, up and down the tiers.

import type { BuddyMemoryView } from "@orb/contracts/buddy";
import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyMemoryParams, ListBuddySessionsParams, SetBuddyMemoryOnParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { recordCompanionEvent, writeMemoryOn } from "../persistence/companion.ts";
import type { MemoryKey } from "../persistence/memories.ts";
import { forgetMemoryRows, insertMemory, keepMemoryRow, selectKeptMemories, selectMemories } from "../persistence/memories.ts";
import { chargeSpend } from "../persistence/spend.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { loopConnection } from "../substrate/connection.ts";
import { childrenOf, parentOf, writeMemoryText } from "../substrate/memory.ts";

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
      const owner = { ownerUserId: principal.userId, agentUserId };
      const key: MemoryKey = { branchId: sessionId, tier, blockIdx };
      if (!(await keepMemoryRow(ctx.buddyDb, principal.userId, key, ctx.now()))) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
      await recordCompanionEvent(ctx.db, agentUserId, "memory-kept", ctx.now());
      // Climb while each block above holds every child kept: one consolidation per completed block, to the top tier.
      let place: Omit<MemoryKey, "branchId"> = { tier, blockIdx };
      for (let parent = parentOf(place); parent !== null; parent = parentOf(place)) {
        const kept = await selectKeptMemories(ctx.buddyDb, principal.userId, sessionId);
        const children = childrenOf(parent).map((child) => kept.find((row) => row.tier === child.tier && row.blockIdx === child.blockIdx));
        if (children.some((child) => child === undefined) || kept.some((row) => row.tier === parent.tier && row.blockIdx === parent.blockIdx)) {
          return;
        }
        const signal = new AbortController().signal;
        const resolved = await loopConnection(ctx, principal, signal);
        const { text, usage } = await writeMemoryText(ctx, {
          resolved,
          kind: "consolidation",
          source: children.map((child) => child?.text ?? "").join("\n\n"),
          signal,
        });
        await chargeSpend(ctx, principal.userId, usage, resolved.provider.metered);
        await insertMemory(ctx.buddyDb, owner, { branchId: sessionId, ...parent, text, keptAt: ctx.now(), at: ctx.now() });
        place = parent;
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
