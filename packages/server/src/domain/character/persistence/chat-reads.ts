// The character reads chat makes, built here so chat never names the `characters` table. Each answers only for the
// ids or the column it is given; the room scope is chat's. The two SQL fragments exist for reads chat must keep inside
// one of its own statements: they are predicates over the column chat hands in, built from this table.

import { characters } from "@orb/db";
import { chunkBoundValues } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { CharacterId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, exists, inArray, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

// The binds an id-list read holds beside its list (an owner, a scope flag), reserved so the whole statement fits the cap.
const SCOPED_FILTER_BIND_BUDGET = 2;

/** One character as chat reads it. */
export interface ChatCharacterReadRow {
  readonly id: CharacterId;
  readonly ownerId: UserId;
  readonly name: string;
  readonly synthetic: boolean;
  readonly avatarAssetId: typeof characters.$inferSelect.avatarAssetId;
}

/** The row of each of the given character ids that exists. */
export function createChatCharacterRows(handle: DatabaseHandle): (ids: readonly CharacterId[]) => Promise<ReadonlyMap<CharacterId, ChatCharacterReadRow>> {
  const db = databaseForOwner(handle);
  return async (ids): Promise<ReadonlyMap<CharacterId, ChatCharacterReadRow>> => {
    const found = new Map<CharacterId, ChatCharacterReadRow>();
    for (const chunk of chunkBoundValues([...new Set(ids)], 0)) {
      const rows = await db
        .select({
          id: characters.id,
          ownerId: characters.ownerId,
          name: characters.name,
          synthetic: characters.synthetic,
          avatarAssetId: characters.avatarAssetId,
        })
        .from(characters)
        .where(inArray(characters.id, chunk));
      for (const row of rows) {
        found.set(row.id, row);
      }
    }
    return found;
  };
}

/** Which of the given ids are the owner's own seatable cards.
 *  @remarks SECURITY: a synthetic group row is room machinery whose id narrator messages expose; seated, it becomes a
 *  card a handoff copies and the room's narrator identity squats a seat. */
export function createSeatableCharacterIds(handle: DatabaseHandle): (ownerId: UserId, ids: readonly CharacterId[]) => Promise<ReadonlySet<CharacterId>> {
  const db = databaseForOwner(handle);
  return async (ownerId, ids): Promise<ReadonlySet<CharacterId>> => {
    const seatable = new Set<CharacterId>();
    for (const chunk of chunkBoundValues(ids, SCOPED_FILTER_BIND_BUDGET)) {
      const rows = await db
        .select({ id: characters.id })
        .from(characters)
        .where(and(inArray(characters.id, chunk), eq(characters.ownerId, ownerId), eq(characters.synthetic, false)));
      for (const row of rows) {
        seatable.add(row.id);
      }
    }
    return seatable;
  };
}

/** A predicate true when the character in `characterId` has a lower-cased name matching the LIKE `pattern`. */
export function createCharacterNameLikeSql(handle: DatabaseHandle): (characterId: AnySQLiteColumn, pattern: string) => SQL {
  const db = databaseForOwner(handle);
  return (characterId, pattern) =>
    exists(
      db
        .select({ named: sql`1` })
        .from(characters)
        .where(and(eq(characters.id, characterId), sql`lower(${characters.name}) like ${pattern}`)),
    );
}

/** A predicate true when the character in `characterId` is `ownerId`'s. */
export function createCharacterOwnedSql(handle: DatabaseHandle): (characterId: AnySQLiteColumn, ownerId: UserId) => SQL {
  const db = databaseForOwner(handle);
  return (characterId, ownerId) =>
    exists(
      db
        .select({ owned: sql`1` })
        .from(characters)
        .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId))),
    );
}
