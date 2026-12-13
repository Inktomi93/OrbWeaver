// The persona read chat makes, built here so chat never names the `personas` table. It answers only for the ids it is
// given; which persona a room may show (the seat's own owner, the pin) is chat's rule over the owner it returns.

import { personas } from "@orb/db";
import { chunkBoundValues } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AssetId, PersonaId, UserId } from "@orb/kit/ids";
import { inArray } from "drizzle-orm";

/** One persona as chat reads it. */
export interface ChatPersonaReadRow {
  readonly id: PersonaId;
  readonly ownerId: UserId;
  readonly name: string;
  readonly description: string;
  readonly avatarAssetId: AssetId | null;
}

/** The row of each of the given persona ids that exists. */
export function createChatPersonaRows(handle: DatabaseHandle): (ids: readonly PersonaId[]) => Promise<ReadonlyMap<PersonaId, ChatPersonaReadRow>> {
  const db = databaseForOwner(handle);
  return async (ids): Promise<ReadonlyMap<PersonaId, ChatPersonaReadRow>> => {
    const found = new Map<PersonaId, ChatPersonaReadRow>();
    for (const chunk of chunkBoundValues([...new Set(ids)], 0)) {
      const rows = await db
        .select({ id: personas.id, ownerId: personas.ownerId, name: personas.name, description: personas.description, avatarAssetId: personas.avatarAssetId })
        .from(personas)
        .where(inArray(personas.id, chunk));
      for (const row of rows) {
        found.set(row.id, row);
      }
    }
    return found;
  };
}
