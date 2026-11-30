// domain/buddy/persistence/reactions — the familiar's kept reaction lines. The key is the event's host id, so a second
// write for one event is a no-op. The newest row is the user's cooldown clock. A line is read only for the Den.

import type { BuddyEvent, BuddyReactionSource, BuddyReactionView } from "@orb/contracts/buddy";
import { BUDDY_REACTION_HISTORY_MAX } from "@orb/contracts/buddy";
import type { Db } from "@orb/db";
import { buddyReactions } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";

// Two reactions at one instant (a failure that skips the cooldown) read newest-written first.
const WRITE_ORDER = sql`rowid`;

/** Whether the familiar already reacted to `eventKey`, and when it last reacted to anything, or `null` before the first. */
export async function reactionState(db: Db, agentUserId: UserId, eventKey: string): Promise<{ readonly seen: boolean; readonly newestAt: number | null }> {
  const seen = await db
    .select({ at: buddyReactions.at })
    .from(buddyReactions)
    .where(and(eq(buddyReactions.agentUserId, agentUserId), eq(buddyReactions.eventKey, eventKey)))
    .limit(1);
  const newest = await db
    .select({ at: buddyReactions.at })
    .from(buddyReactions)
    .where(eq(buddyReactions.agentUserId, agentUserId))
    .orderBy(desc(buddyReactions.at))
    .limit(1);
  return { seen: seen.length > 0, newestAt: newest[0]?.at ?? null };
}

/** Keep one reaction, then drop the oldest past the history cap. A second write for the same event keeps the first. */
export async function insertReaction(
  db: Db,
  row: {
    readonly agentUserId: UserId;
    readonly eventKey: string;
    readonly event: BuddyEvent;
    readonly line: string;
    readonly source: BuddyReactionSource;
    readonly at: number;
  },
): Promise<void> {
  await db.insert(buddyReactions).values(row).onConflictDoNothing();
  await trimReactions(db, row.agentUserId);
}

/** Drop the oldest of `agentUserId`'s reactions past the history cap. */
export async function trimReactions(db: Db, agentUserId: UserId): Promise<void> {
  const kept = db
    .select({ eventKey: buddyReactions.eventKey })
    .from(buddyReactions)
    .where(eq(buddyReactions.agentUserId, agentUserId))
    .orderBy(desc(buddyReactions.at), desc(WRITE_ORDER))
    .limit(BUDDY_REACTION_HISTORY_MAX);
  await db.delete(buddyReactions).where(and(eq(buddyReactions.agentUserId, agentUserId), notInArray(buddyReactions.eventKey, kept)));
}

/** The kept reactions of `agentUserId`, newest first. */
export async function selectReactions(db: Db, agentUserId: UserId): Promise<readonly BuddyReactionView[]> {
  return await db
    .select({ event: buddyReactions.event, line: buddyReactions.line, source: buddyReactions.source, at: buddyReactions.at })
    .from(buddyReactions)
    .where(eq(buddyReactions.agentUserId, agentUserId))
    .orderBy(desc(buddyReactions.at), desc(WRITE_ORDER))
    .limit(BUDDY_REACTION_HISTORY_MAX);
}
