// domain/buddy/persistence/memory-calls — the memory model calls of a session (D364): one row per memory-grid cell,
// summing the usage of every digest or consolidation that wrote it, so the workspace limit counts them beside the loop
// entries. A row outlives a forget of its memory, so forgetting never gives spend back.

import type { BuddyDb } from "@orb/db";
import { buddyMemoryCalls } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { and, eq, sql } from "drizzle-orm";
import type { BuddyStepUsage } from "../contract/loop.ts";
import type { MemoryKey } from "./memories.ts";
import type { WorkspaceOwner } from "./workspace.ts";

/** Add one call's usage to its cell. */
export async function recordMemoryCall(
  db: BuddyDb,
  owner: WorkspaceOwner,
  call: { readonly key: MemoryKey; readonly usage: BuddyStepUsage; readonly at: number },
): Promise<void> {
  const { key, usage, at } = call;
  const tokens = (usage.tokensIn ?? 0) + (usage.tokensOut ?? 0);
  const costUsd = usage.costUsd ?? 0;
  await db
    .insert(buddyMemoryCalls)
    .values({ ...owner, ...key, tokens, costUsd, updatedAt: at })
    .onConflictDoUpdate({
      target: [buddyMemoryCalls.branchId, buddyMemoryCalls.tier, buddyMemoryCalls.blockIdx],
      set: { tokens: sql`${buddyMemoryCalls.tokens} + ${tokens}`, costUsd: sql`${buddyMemoryCalls.costUsd} + ${costUsd}`, updatedAt: at },
    });
}

/** Every memory call's usage in the session, as one usage per cell. */
export async function selectMemoryCallUsages(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<readonly BuddyStepUsage[]> {
  const rows = await db
    .select({ tokens: buddyMemoryCalls.tokens, costUsd: buddyMemoryCalls.costUsd })
    .from(buddyMemoryCalls)
    .where(and(eq(buddyMemoryCalls.ownerUserId, ownerUserId), eq(buddyMemoryCalls.branchId, branchId)));
  return rows.map((row) => ({ tokensIn: row.tokens, tokensOut: 0, costUsd: row.costUsd }));
}
