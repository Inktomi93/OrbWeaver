// domain/stats/persistence/activity — per-character reply timeline straight from canon (character_stats is
// cumulative). Bucketed by UTC quarter-hour, so the client folds it into the viewer's months. Owner scope is the
// one-home membership definition in `retained-chat-scope.ts` in `@orb/db/query`, so a husk room is invisible here too.

import type { MomentumBucket } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import { ownerChatIds } from "@orb/db/query";
import type { UserId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";
import { calendarBucketStartSql } from "#primitives/calendar-bucket-sql";

/** The owner's characters' assistant replies per (character, UTC quarter-hour), ascending by bucket. */
export async function readMomentumBuckets(db: Db, ownerId: UserId): Promise<Omit<MomentumBucket, "nameIsAmbiguous">[]> {
  const rows = await db.all<Omit<MomentumBucket, "nameIsAmbiguous">>(sql`
    SELECT m.character_id AS characterId, MIN(c.name) AS name, MIN(c.handle) AS handle,
           ${calendarBucketStartSql(sql`m.created_at`)} AS bucketStart, COUNT(*) AS replies
    FROM messages m
    JOIN characters c ON c.id = m.character_id
    WHERE c.owner_id = ${ownerId} AND m.role = 'assistant'
      AND m.chat_id IN (${ownerChatIds(ownerId)})
    GROUP BY m.character_id, bucketStart
    ORDER BY bucketStart, m.character_id
  `);
  return rows;
}
