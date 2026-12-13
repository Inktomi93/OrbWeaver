// Labeled checkpoints; each one's bookmark snapshot shares its write batch, and the composite FK admits only it.
// Restore owns its narrator/state batch in the verb; the snapshot FK remains RESTRICT.

import type { RoomClaim } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { rpgCheckpoints, rpgSnapshots } from "@orb/db";
import { batchMany } from "@orb/db/query";
import type { RpgCheckpointId, RpgGameId } from "@orb/kit/ids";
import { desc, eq } from "drizzle-orm";
import type { NewRpgCheckpoint, RpgCheckpointRow, RpgSnapshotRow } from "../contract/service.ts";
import { claimedInsertStatement, gameOutsideClaim } from "./claimed-game.ts";
import { bookmarkSnapshotRow } from "./snapshots.ts";

/** Commit the checkpoint and its bookmark copy of `source` together into a game of the claimed room, without a durable
 *  half on failure. A game outside the room writes neither row and is refused as not-found. */
export async function insertCheckpoint(db: Db, claim: RoomClaim, values: NewRpgCheckpoint, source: RpgSnapshotRow): Promise<RpgCheckpointRow> {
  const bookmark = bookmarkSnapshotRow(source, { id: values.snapshotId, gameId: values.gameId, now: values.createdAt });
  await db.batch(batchMany([claimedInsertStatement(db, claim, rpgSnapshots, bookmark), claimedInsertStatement(db, claim, rpgCheckpoints, values)]));
  const row = await findCheckpoint(db, values.id);
  if (row === undefined) {
    throw gameOutsideClaim(claim);
  }
  return row;
}

/** All checkpoints for a game, newest-first. */
export function listCheckpoints(db: Db, gameId: RpgGameId): Promise<RpgCheckpointRow[]> {
  return db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.gameId, gameId)).orderBy(desc(rpgCheckpoints.createdAt), desc(rpgCheckpoints.id));
}

/** One checkpoint by id (the restore target — the verb reads its `snapshotId`), or `undefined`. */
export async function findCheckpoint(db: Db, id: RpgCheckpointId): Promise<RpgCheckpointRow | undefined> {
  const rows = await db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.id, id)).limit(1);
  return rows[0];
}
