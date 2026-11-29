// domain/buddy/verbs/connection — the buddy role's connection for a model call, its context size, and the spend
// ledger charge every priced call makes. The workspace loop and the chat turn both run on it.

import type { Principal } from "@orb/contracts/identity";
import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { ChatResult, Resolved } from "@orb/inference";
import { generationOf, NoConnectionError } from "@orb/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyContextView, BuddyStepUsage } from "../contract/loop.ts";
import { BUDDY_SPEND_KIND } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";
import { selectContextTokens } from "../persistence/settings.ts";
import { contextSizeOf } from "../substrate/context.ts";

export type BuddyConnection = Resolved<typeof BUDDY_TASK>;

export async function loopConnection(ctx: BuddyContext, principal: Principal, signal: AbortSignal): Promise<BuddyConnection> {
  let resolved: BuddyConnection;
  try {
    resolved = await ctx.resolveBuddyConnection(principal, signal);
  } catch (err) {
    if (err instanceof NoConnectionError) {
      const unset = new DomainOperationError(BUDDY_OP_CODES.modelUnset, "assign a model to your buddy's role first");
      unset.cause = err;
      throw unset;
    }
    throw err;
  }
  if (generationOf(resolved).tools === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.modelNoTools, "your buddy's model makes no tool calls; assign a model that does");
  }
  return resolved;
}

export async function contextViewOf(ctx: BuddyContext, agentUserId: UserId, resolved: BuddyConnection): Promise<Omit<BuddyContextView, "fill">> {
  return contextSizeOf(generationOf(resolved), await selectContextTokens(ctx.db, agentUserId));
}

export function usageOf(result: ChatResult): BuddyStepUsage {
  return { tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut, costUsd: result.usage.costUsd };
}

// A priced call leaves no canon row of its own, so its money lands in the spend ledger. A crash between the entry and
// this charge loses the charge only: a build's cap reads its spend from the entries.
export async function chargeSpend(ctx: BuddyContext, ownerUserId: UserId, usage: BuddyStepUsage, metered: boolean): Promise<void> {
  if (!metered || usage.costUsd === null || usage.costUsd <= 0) {
    return;
  }
  const stmts: BatchStmt[] = [];
  ctx.recordLedgerSpend(stmts, ctx.db, { kind: BUDDY_SPEND_KIND, ownerId: ownerUserId, costUsd: usage.costUsd, now: ctx.now() });
  await ctx.db.batch(batchMany(stmts));
}
