// domain/buddy/persistence/memories — what the buddy remembers of its work with its user (D55's tier grid). A tier-0
// row is one build's digest, at the build's ordinal; a row one tier up covers `BUDDY_MEMORY_FAN_OUT` of the tier below.
// A row with no `kept_at` waits for the user: only `listMemories` reads it, and recall never does. Forgetting a row
// removes every row whose span overlaps it, up and down the tiers, so no consolidation keeps what was forgotten.

import type { BuddyDb } from "@orb/db";
import { buddyMemories } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { spanOf } from "../substrate/memory.ts";
import type { WorkspaceOwner } from "./workspace.ts";

export interface MemoryRow {
  readonly branchId: BuddyBranchId;
  readonly tier: number;
  readonly blockIdx: number;
  readonly text: string;
  readonly keptAt: number | null;
  readonly createdAt: number;
}

export interface MemoryKey {
  readonly branchId: BuddyBranchId;
  readonly tier: number;
  readonly blockIdx: number;
}

const COLUMNS = {
  branchId: buddyMemories.branchId,
  tier: buddyMemories.tier,
  blockIdx: buddyMemories.blockIdx,
  text: buddyMemories.text,
  keptAt: buddyMemories.keptAt,
  createdAt: buddyMemories.createdAt,
};

const keyOf = (ownerUserId: UserId, key: MemoryKey): SQL | undefined =>
  and(
    eq(buddyMemories.ownerUserId, ownerUserId),
    eq(buddyMemories.branchId, key.branchId),
    eq(buddyMemories.tier, key.tier),
    eq(buddyMemories.blockIdx, key.blockIdx),
  );

/** Every memory of the owner, kept or waiting, in grid order. */
export async function selectMemories(db: BuddyDb, ownerUserId: UserId): Promise<readonly MemoryRow[]> {
  return await db
    .select(COLUMNS)
    .from(buddyMemories)
    .where(eq(buddyMemories.ownerUserId, ownerUserId))
    .orderBy(asc(buddyMemories.branchId), asc(buddyMemories.tier), asc(buddyMemories.blockIdx));
}

/** The kept memories of one session: all recall may read. */
export async function selectKeptMemories(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<readonly MemoryRow[]> {
  return await db
    .select(COLUMNS)
    .from(buddyMemories)
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), eq(buddyMemories.branchId, branchId), isNotNull(buddyMemories.keptAt)))
    .orderBy(asc(buddyMemories.tier), asc(buddyMemories.blockIdx));
}

/** Write a memory once; a second write at the same place keeps the first. */
export async function insertMemory(
  db: BuddyDb,
  owner: WorkspaceOwner,
  row: MemoryKey & { readonly text: string; readonly keptAt: number | null; readonly at: number },
): Promise<void> {
  await db
    .insert(buddyMemories)
    .values({ ...owner, branchId: row.branchId, tier: row.tier, blockIdx: row.blockIdx, text: row.text, keptAt: row.keptAt, createdAt: row.at })
    .onConflictDoNothing();
}

/** Keep a waiting memory. Answers whether one was waiting there. */
export async function keepMemoryRow(db: BuddyDb, ownerUserId: UserId, key: MemoryKey, at: number): Promise<boolean> {
  const rows = await db
    .update(buddyMemories)
    .set({ keptAt: at })
    .where(and(keyOf(ownerUserId, key), isNull(buddyMemories.keptAt)))
    .returning({ tier: buddyMemories.tier });
  return rows.length > 0;
}

/** Remove the memory and every one whose span overlaps it. Answers how many went. */
export async function forgetMemoryRows(db: BuddyDb, ownerUserId: UserId, key: MemoryKey): Promise<number> {
  const rows = await db
    .select(COLUMNS)
    .from(buddyMemories)
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), eq(buddyMemories.branchId, key.branchId)));
  const target = spanOf(key);
  const overlapping = rows.filter((row) => {
    const span = spanOf(row);
    return span.start < target.end && target.start < span.end;
  });
  if (!overlapping.some((row) => row.tier === key.tier && row.blockIdx === key.blockIdx)) {
    return 0;
  }
  for (const row of overlapping) {
    await db.delete(buddyMemories).where(keyOf(ownerUserId, row));
  }
  return overlapping.length;
}
