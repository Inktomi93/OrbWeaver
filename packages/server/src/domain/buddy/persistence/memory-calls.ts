// domain/buddy/persistence/memory-calls — the memory model calls of a session (D364): one row per fact extraction,
// holding the usage of every attempt that answered, so the workspace limit counts them beside the loop entries. A row
// also marks how far the session has been read, so no entry is extracted twice. A row outlives a forget of its facts,
// so forgetting never gives spend back.

import type { BuddyDb } from "@orb/db";
import { buddyMemoryCalls } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { and, eq, max } from "drizzle-orm";
import type { BuddyStepUsage } from "../contract/loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

interface CallScope {
  readonly ownerUserId: UserId;
  readonly branchId: BuddyBranchId;
}

/** Record one extraction run: what it spent, and the last entry it read. */
export async function recordMemoryCall(
  db: BuddyDb,
  call: { readonly owner: WorkspaceOwner; readonly branchId: BuddyBranchId; readonly throughSeq: number; readonly usage: BuddyStepUsage; readonly at: number },
): Promise<void> {
  const { owner, branchId, throughSeq, usage, at } = call;
  await db.insert(buddyMemoryCalls).values({
    ...owner,
    branchId,
    throughSeq,
    tokens: (usage.tokensIn ?? 0) + (usage.tokensOut ?? 0),
    costUsd: usage.costUsd ?? 0,
    createdAt: at,
  });
}

/** The last loop entry an extraction of the session read, or `null` before its first. */
export async function selectExtractedThrough(db: BuddyDb, scope: CallScope): Promise<number | null> {
  const rows = await db
    .select({ through: max(buddyMemoryCalls.throughSeq) })
    .from(buddyMemoryCalls)
    .where(and(eq(buddyMemoryCalls.ownerUserId, scope.ownerUserId), eq(buddyMemoryCalls.branchId, scope.branchId)));
  return rows[0]?.through ?? null;
}

/** Every memory call's usage in the session, one usage per extraction run. */
export async function selectMemoryCallUsages(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<readonly BuddyStepUsage[]> {
  const rows = await db
    .select({ tokens: buddyMemoryCalls.tokens, costUsd: buddyMemoryCalls.costUsd })
    .from(buddyMemoryCalls)
    .where(and(eq(buddyMemoryCalls.ownerUserId, ownerUserId), eq(buddyMemoryCalls.branchId, branchId)));
  return rows.map((row) => ({ tokensIn: row.tokens, tokensOut: 0, costUsd: row.costUsd }));
}
