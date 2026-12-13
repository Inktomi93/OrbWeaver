// The live moves of `owner_stats.characters` that no `StatsDelta` can carry: a delete and a handoff re-point change
// the count only when ONE character's seats change, so each op decides inside its own statement from the same relation
// the rebuild counts (`characterHoldsRetainedSeat`), which spend's count statement places as a stats-built operand. A delta's `newCharacter` is unconditional and only adds.
// Both ops assume the owner's `owner_stats` row exists: a counted character was seated by a write that created it.

import type { ShiftCharacterCensus } from "@orb/contracts/chat";
import { characterHoldsRetainedSeat } from "@orb/db/query";
import type { CharacterId, UserId } from "@orb/kit/ids";
import { not } from "drizzle-orm";
import type { BoundStatsWrites } from "../contract/rebuild-from-canon.ts";

type Shift = Parameters<ShiftCharacterCensus<unknown, unknown>>[2];

/** Lower the count when the character about to be deleted holds a seat, behind the canon-version bump. Must precede
 *  the delete: the cascade removes the seats the guard reads. */
export function retireCharacterCensus(
  write: BoundStatsWrites,
  { ownerId, characterId }: { readonly ownerId: UserId; readonly characterId: CharacterId },
): void {
  write.bumpStatsCanonVersion(ownerId);
  write.shiftCharacterCount({ ownerId, direction: -1, when: characterHoldsRetainedSeat(ownerId, characterId) });
}

/** Move the count with one character's seat in `chatId`, unless another started room already holds it there. */
export function shiftCharacterCensus(write: BoundStatsWrites, { ownerId, characterId, chatId, direction }: Shift): void {
  write.shiftCharacterCount({ ownerId, direction, when: not(characterHoldsRetainedSeat(ownerId, characterId, chatId)) });
}
