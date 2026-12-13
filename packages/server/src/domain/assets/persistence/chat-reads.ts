// The asset reads chat makes, built here so chat never names the `assets` table. The SQL fragment exists for a room
// write that must test the asset inside its own statement: a predicate over the value chat hands in.

import { assets } from "@orb/db";
import { chunkBoundValues } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AssetId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, exists, inArray, sql } from "drizzle-orm";

/** The content hash of each of the given asset ids that exists. */
export function createAssetHashes(handle: DatabaseHandle): (ids: readonly AssetId[]) => Promise<ReadonlyMap<AssetId, string>> {
  const db = databaseForOwner(handle);
  return async (ids): Promise<ReadonlyMap<AssetId, string>> => {
    const found = new Map<AssetId, string>();
    for (const chunk of chunkBoundValues([...new Set(ids)], 0)) {
      const rows = await db.select({ id: assets.id, hash: assets.hash }).from(assets).where(inArray(assets.id, chunk));
      for (const row of rows) {
        found.set(row.id, row.hash);
      }
    }
    return found;
  };
}

/** A predicate true when the asset exists, and is `ownerId`'s when one is given. */
export function createAssetExistsSql(handle: DatabaseHandle): (assetId: AssetId, ownerId?: UserId) => SQL {
  const db = databaseForOwner(handle);
  return (assetId, ownerId) =>
    exists(
      db
        .select({ one: sql`1` })
        .from(assets)
        .where(ownerId === undefined ? eq(assets.id, assetId) : and(eq(assets.id, assetId), eq(assets.ownerId, ownerId))),
    );
}
