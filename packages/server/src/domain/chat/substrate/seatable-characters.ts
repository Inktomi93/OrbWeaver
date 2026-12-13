// The one gate every seat writer runs before a character row is seated, including a fork's copied seats. Which ids
// are seatable is the character domain's answer (`ChatOwnerReads.seatableCharacterIds`).

import { DomainNotFoundError } from "@orb/kit/errors";
import type { CharacterId, UserId } from "@orb/kit/ids";
import type { ChatOwnerReads } from "../contract/owner-reads.ts";

/** Refuse any id `seatableCharacterIds` drops, with the leak-free not-found a stranger's id gets, naming the first
 *  such id in input order. */
export async function assertSeatableCharacters(
  reads: Pick<ChatOwnerReads, "seatableCharacterIds">,
  ownerId: UserId,
  characterIds: readonly CharacterId[],
): Promise<void> {
  const seatable = await reads.seatableCharacterIds(ownerId, characterIds);
  const refused = characterIds.find((characterId) => !seatable.has(characterId));
  if (refused !== undefined) {
    throw new DomainNotFoundError({ kind: "character", id: refused });
  }
}
