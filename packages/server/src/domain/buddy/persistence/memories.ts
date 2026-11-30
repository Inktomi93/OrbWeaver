// domain/buddy/persistence/memories — the facts the buddy keeps about its user, one row each. A row with no `kept_at`
// waits for the user: only `listMemories` reads it, and recall never does. A fact found again bumps its use instead of
// writing a second row. Forgetting deletes the row.

import type { BuddyMemoryKind } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import { buddyMemories } from "@orb/db/buddy-schema";
import { batchMany } from "@orb/db/query";
import type { BuddyMemoryId, UserId } from "@orb/kit/ids";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { WorkspaceOwner } from "./workspace.ts";

export interface MemoryRow {
  readonly id: BuddyMemoryId;
  readonly kind: BuddyMemoryKind;
  readonly text: string;
  readonly useCount: number;
  readonly lastUsedAt: number;
  readonly keptAt: number | null;
  readonly createdAt: number;
}

const COLUMNS = {
  id: buddyMemories.id,
  kind: buddyMemories.kind,
  text: buddyMemories.text,
  useCount: buddyMemories.useCount,
  lastUsedAt: buddyMemories.lastUsedAt,
  keptAt: buddyMemories.keptAt,
  createdAt: buddyMemories.createdAt,
};

/** Every fact of the owner, kept or waiting, newest first. */
export async function selectMemories(db: BuddyDb, ownerUserId: UserId): Promise<readonly MemoryRow[]> {
  return await db
    .select(COLUMNS)
    .from(buddyMemories)
    .where(eq(buddyMemories.ownerUserId, ownerUserId))
    .orderBy(desc(buddyMemories.createdAt), asc(buddyMemories.id));
}

/** The owner's kept facts in recall's rank: most used first, then the most recently used. */
export async function selectRankedKeptMemories(db: BuddyDb, ownerUserId: UserId): Promise<readonly MemoryRow[]> {
  return await db
    .select(COLUMNS)
    .from(buddyMemories)
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), isNotNull(buddyMemories.keptAt)))
    .orderBy(desc(buddyMemories.useCount), desc(buddyMemories.lastUsedAt), asc(buddyMemories.id));
}

/** Write each fact as a pending one; a fact the owner already holds, kept or waiting, counts one more use instead. */
export async function upsertFacts(
  db: BuddyDb,
  owner: WorkspaceOwner,
  facts: readonly { readonly id: BuddyMemoryId; readonly kind: BuddyMemoryKind; readonly text: string }[],
  at: number,
): Promise<void> {
  if (facts.length === 0) {
    return;
  }
  await db.batch(
    batchMany(
      facts.map((fact) =>
        db
          .insert(buddyMemories)
          .values({ ...owner, id: fact.id, kind: fact.kind, text: fact.text, useCount: 0, lastUsedAt: at, keptAt: null, createdAt: at })
          .onConflictDoUpdate({
            target: [buddyMemories.ownerUserId, buddyMemories.kind, buddyMemories.text],
            set: { useCount: sql`${buddyMemories.useCount} + 1`, lastUsedAt: at },
          }),
      ),
    ),
  );
}

/** Count one use of each recalled fact. */
export async function markMemoriesUsed(db: BuddyDb, ownerUserId: UserId, ids: readonly BuddyMemoryId[], at: number): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await db
    .update(buddyMemories)
    .set({ useCount: sql`${buddyMemories.useCount} + 1`, lastUsedAt: at })
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), inArray(buddyMemories.id, [...ids])));
}

/** Delete the owner's facts, kept or waiting, last used before `before`. */
export async function deleteUnusedMemories(db: BuddyDb, ownerUserId: UserId, before: number): Promise<void> {
  await db.delete(buddyMemories).where(and(eq(buddyMemories.ownerUserId, ownerUserId), lt(buddyMemories.lastUsedAt, before)));
}

/** Keep a waiting fact. Answers whether the owner had one waiting under that id. */
export async function keepMemoryRow(db: BuddyDb, ownerUserId: UserId, id: BuddyMemoryId, at: number): Promise<boolean> {
  const rows = await db
    .update(buddyMemories)
    .set({ keptAt: at })
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), eq(buddyMemories.id, id), isNull(buddyMemories.keptAt)))
    .returning({ id: buddyMemories.id });
  return rows.length > 0;
}

/** Delete one of the owner's facts. Answers whether there was one. */
export async function forgetMemoryRow(db: BuddyDb, ownerUserId: UserId, id: BuddyMemoryId): Promise<boolean> {
  const rows = await db
    .delete(buddyMemories)
    .where(and(eq(buddyMemories.ownerUserId, ownerUserId), eq(buddyMemories.id, id)))
    .returning({ id: buddyMemories.id });
  return rows.length > 0;
}
