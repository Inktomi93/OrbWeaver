// Assets stores the bundled art through its own guard; character and persona seeders consume these ops.

// Assets produces this owned plate identity; settings consumes it to append the ordinary background library.

import type { AssetBlobRef, AssetCasRef, AssetKind, OwnedAssetBytes, StoredAsset } from "@orb/contracts/assets";
import type { DomainEvent } from "@orb/contracts/events";
import type { Principal } from "@orb/contracts/identity";
import type { AssetId, CharacterHandle, CharacterId, UserId } from "@orb/kit/ids";
import type { PubSub } from "@orb/kit/pubsub";

/** Re-own ONE image blob into the recipient's library, returning the RECIPIENT's asset id (or `null` when
 *  the source asset is gone / not the old host's — the copy then lands without that picture rather than not
 *  at all).
 *
 *  A copy CANNOT carry an asset id verbatim: `assets` is per-owner with a `(owner_id, hash)` dedup key
 *  (D21), so a foreign id on the nominee's card is a pointer into a library they cannot read AND a GC root
 *  holding the departed host's blob alive through a row they no longer control. Content-addressing makes the
 *  re-own cheap and idempotent — the same bytes under an owner who already has them resolve to their existing
 *  row rather than a second copy. Injected (assets owns the table); wired at the entry composition root.
 *
 *  TWO CARRIED PICTURES, ONE PORT. The avatar and the card's carried BACKGROUND (`background_override`
 *  `kind:"asset"`) are the same fact on two columns, so both re-own here: copying either by id would land the
 *  exact pointer-into-a-foreign-library this port exists to prevent, and the UPDATE path already refuses it
 *  (`ensureBackgroundOverrideOwned`), so a handoff copy is not the one write that lands a card the owner's own
 *  edit verb would reject. `kind` is the ASSET KIND the re-owned row is stored under, because the two are
 *  genuinely different kinds in the CAS index (a background is not an avatar to the gallery or to any per-kind
 *  read), never a caller-chosen label. */
export type CopyAssetToOwner = (args: {
  readonly fromOwnerId: UserId;
  readonly toOwnerId: UserId;
  readonly assetId: AssetId;
  readonly kind: Extract<AssetKind, "avatar" | "background">;
}) => Promise<AssetId | null>;

/** Resolves an asset id to just its content hash — a hash is not a secret, so this is a bare lookup, never
 *  an existence/ownership oracle. Null for a null id or a gone row. */
export type ResolveAssetHashOp = (assetId: AssetId | null) => Promise<string | null>;

/** The send-attach trust boundary: given the acting principal's userId + claimed attachment ids, returns
 *  the subset they actually own. The verb rejects a send whose claimed ids aren't all returned. */
export type FilterOwnedAssetIdsOp = (userId: UserId, assetIds: readonly AssetId[]) => Promise<readonly AssetId[]>;

export type LoadAssetBytes = (assetId: AssetId) => Promise<Uint8Array | undefined>;
export interface AssetEmbeddingReads {
  readonly loadAssetOwner: (assetId: AssetId) => Promise<UserId | null>;
  /** Every kind the asset is used as; `null` when the row is gone. */
  readonly loadAssetKinds: (assetId: AssetId) => Promise<readonly AssetKind[] | null>;
  readonly loadAssetMime: (assetId: AssetId) => Promise<string | null>;
  readonly loadAssetHash: (assetId: AssetId) => Promise<string | null>;
  readonly loadAssetBytes: LoadAssetBytes;
}

export interface StoreParams {
  readonly principal: Principal;
  /** The raw bytes to content-address. The CAS hashes them; the `hash`/`size` are derived, not supplied. */
  readonly bytes: Uint8Array;
  readonly kind: AssetKind;
  /** The claimed MIME. With `enforceMagic`, verified against the byte signature before reaching CAS. */
  readonly mime: string;
  /** Verify the claimed mime against the magic bytes (the upload boundary passes `true`).
   *  Omitted/`false` for trusted non-HTTP callers (DR rebuild, future import backfill). */
  readonly enforceMagic?: boolean;
  /** The hard cap on the byte length accepted into the CAS. Rejected BEFORE the blob is written
   *  (the store's own belt, over and above the HTTP route's body cap). Omitted = no store-level cap (trusted
   *  callers whose input is already bounded). The asset-bearing upload/import paths pass it. */
  readonly maxBytes?: number;
  /** The cascade depth of the write's author, carried on the `asset.created` the store raises: 0 for a human or
   *  system write, the child depth for a rule-driven one. Required so a writer that forgets it fails `tsc`. */
  readonly automationDepth: number;
}
export type StoreAsset = (params: StoreParams) => Promise<StoredAsset>;
/** The avatar-only store the profile importers call: the assets domain implements it, narrowed to the answer they read. */
export type StoreAvatarAsset = (params: StoreParams & { readonly kind: "avatar" }) => Promise<Pick<StoredAsset, "assetId">>;
/** The read-only twin of {@link StoreAvatarAsset}'s refusals: whether the store keeps `bytes` as an avatar under its
 *  sniffed image type, with the magic check on and `maxBytes` as the cap, asked without writing. */
export type AdmitsAvatar = (params: { readonly bytes: Uint8Array; readonly maxBytes: number }) => boolean;
export type ReadOwnedAssetBytes = (caller: Principal, assetId: AssetId) => Promise<OwnedAssetBytes>;

/** Un-principal row lookup; undefined when no such row. */
export type AssetCasRefByIdOp = (assetId: AssetId) => Promise<AssetCasRef | undefined>;

/** CAS bytes of an asset by id alone, no owner gate. */
export type LoadAssetBytesOp = (assetId: AssetId) => Promise<Uint8Array | null>;

/** Stores generated bytes of one kind under a principal, with the magic-byte check on. */
export type GeneratedAssetStore = (
  params: Pick<StoreParams, "principal" | "bytes" | "kind" | "mime"> & { readonly automationDepth: number },
) => Promise<StoredAsset>;

/** Stores a staged card PNG under its owner, un-principal and without the magic check, and answers its asset id: the
 *  gallery's avatar backfill calls it only for bytes it already proved against the card's recorded import hash. */
export type StoreStagedCard = (ownerId: UserId, bytes: Uint8Array) => Promise<AssetId>;

/** Best-effort reap of assets a deleted owner row may have orphaned. */
export type ReapAssetsOp = (assetIds: readonly AssetId[]) => Promise<void>;

/** A render ref beside its asset's owner: the row the chat-scoped render resolver tests against the room. */
export interface AssetBlobRefHolder {
  readonly ref: AssetBlobRef;
  readonly ownerId: UserId;
}

/** The rows the co-participant gate's hash lookup may answer for, both from the gate's own room read: the present
 *  humans of the caller's rooms, and the avatars of those rooms' pins, whose owners may have left. */
export interface HashHolderScope {
  readonly ownerIds: readonly UserId[];
  readonly assetIds: readonly AssetId[];
}

/** The assets write for one gallery image a profile import carries: the image stored under the owner (kind `gallery`,
 *  magic-verified, capped) and curated into each character's gallery, idempotent by `(asset, character)`. `created`
 *  counts the gallery rows it added. */
export type ImportGalleryImage = (args: {
  readonly principal: Principal;
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly characterIds: readonly CharacterId[];
}) => Promise<{ readonly created: number }>;

/** Stores one seeded character's bundled avatar, or `null` when the pack ships none or the store fails. */
export type StoreSeedCharacterAvatar = (principal: Principal, handle: CharacterHandle) => Promise<AssetId | null>;

/** Seeds one character's starter gallery from its bundled art. */
export type SeedCharacterGallery = (principal: Principal, characterId: CharacterId, handle: CharacterHandle) => Promise<void>;

/** Stores the bundled default-persona avatar, or `null` when the pack ships none or the store fails. */
export type StoreSeedPersonaAvatar = (principal: Principal) => Promise<AssetId | null>;

/** Content-hash dedup identifies the plate without a separate slug column or seed marker. */
export interface SeededPlateAsset {
  readonly assetId: AssetId;
  readonly assetHash: string;
  readonly mime: string;
}

/** Stores one bundled seed plate for a principal, or `null` when the slug has no shipped plate. */
export type StoreSeedPlate = (principal: Principal, slug: string) => Promise<SeededPlateAsset | null>;

/** The injected op an emitting domain calls; the composition root binds it to the bus. */
export type EmitDomainEvent = PubSub<DomainEvent>["emit"];

/** The principal a user's own authority resolves to when the caller acts on their behalf. */
export type ResolveHostPrincipalOp = (userId: UserId) => Promise<Principal>;
