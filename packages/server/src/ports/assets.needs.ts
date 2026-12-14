import type { AssetBlobRef } from "@orb/contracts/assets";
import type { Principal } from "@orb/contracts/identity";
import type { AssetId, CharacterId, ChatId, UserId } from "@orb/kit/ids";

/** Joins an owned picture to its owner's gallery under the subject character. */
export type ImageryGalleryAdd = (owner: Principal, assetId: AssetId, subjectCharacterId: CharacterId) => Promise<void>;

/** Roster-avatar reference check, never a hash-to-owner oracle: the asset's owner only if the hash is an avatar
 *  or attachment the caller may render in a shared chat, and that owner is present and enabled there (the room's
 *  pinned persona's avatar excepted); `undefined` otherwise. */
export type LoadCoParticipantOwnerOp = (callerId: UserId, hash: string) => Promise<UserId | undefined>;

/** The chat-scoped render resolver: the `(assetId, hash)` pairs among `assetIds` the caller may render in `chatId`
 *  (a structural `message_assets` reference, owner present and enabled, caller present). */
export type LoadChatAssetRefsOp = (callerId: UserId, chatId: ChatId, assetIds: readonly AssetId[]) => Promise<readonly AssetBlobRef[]>;

/** The owner's assets one character's gallery already holds: the gallery-candidate filter of `listOwned` leaves them
 *  out. A read: it writes nothing. A character that is not the owner's holds none. */
export type GalleryHeldAssetIds = (args: { readonly ownerId: UserId; readonly characterId: CharacterId }) => Promise<readonly AssetId[]>;
