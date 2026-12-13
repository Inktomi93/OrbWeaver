// The backfill's GATHER reads `characters`, character's table: a cross-domain read lives in the reader's own
// `persistence/` (Tier-1-DB.md §"Cross-tier composition"); the relink WRITE is character's injected op.

import type { Db } from "@orb/db";
import { characters } from "@orb/db";
import type { CharacterId, UserId } from "@orb/kit/ids";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

// File-local: one staged character the avatar backfill may re-pair. `importHash` is NOT NULL by the query's
// own predicate, but the column is nullable — the caller re-narrows it before the CAS probe.
interface AvatarBackfillCandidate {
  readonly id: CharacterId;
  readonly ownerId: UserId;
  readonly importHash: string | null;
}

/** The GATHER half of the avatar backfill: staged character rows the relink could re-pair — a recorded
 *  card (`importHash`) but no linked avatar. `ownerId === null` is the admin-wide sweep; otherwise
 *  owner-scoped in the WHERE. */
export async function loadAvatarBackfillCandidates(db: Db, ownerId: UserId | null): Promise<AvatarBackfillCandidate[]> {
  const scope =
    ownerId === null
      ? and(isNull(characters.avatarAssetId), isNotNull(characters.importHash))
      : and(eq(characters.ownerId, ownerId), isNull(characters.avatarAssetId), isNotNull(characters.importHash));
  return await db.select({ id: characters.id, ownerId: characters.ownerId, importHash: characters.importHash }).from(characters).where(scope);
}
