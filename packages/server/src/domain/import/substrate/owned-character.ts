// The one mint of an `OwnedCharacter`: an owner-scoped character lookup's answer, paired with the owner the lookup was
// scoped by, so the chat dedup that keys on that pair never sees a character resolved under someone else.

import type { OwnedCharacter } from "@orb/contracts/chat";
import type { CharacterId, UserId } from "@orb/kit/ids";

/** Run `lookup` scoped to `ownerId` and pair what it found with that owner. */
export async function resolveOwnedCharacter<Found extends { readonly characterId: CharacterId }>(
  ownerId: UserId,
  lookup: (ownerId: UserId) => Promise<Found | null>,
): Promise<(Found & { readonly owned: OwnedCharacter }) | null> {
  const found = await lookup(ownerId);
  if (found === null) {
    return null;
  }
  const owned = { ownerId, characterId: found.characterId } as OwnedCharacter;
  return { ...found, owned };
}

/** A lookup answering a bare id, in the shape {@link resolveOwnedCharacter} pairs. */
export function foundCharacter(characterId: CharacterId | null): { readonly characterId: CharacterId } | null {
  return characterId === null ? null : { characterId };
}
