import type { CharacterId, UserId } from "@orb/kit/ids";

/** Which of these content hashes one character's gallery already holds: the key {@link ImportGalleryImage} dedups by.
 *  A read: it writes nothing. A character that is not the owner's holds none. */
export type HeldGalleryHashes = (args: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
  readonly hashes: readonly string[];
}) => Promise<ReadonlySet<string>>;
