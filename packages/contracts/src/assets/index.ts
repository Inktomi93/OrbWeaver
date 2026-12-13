// `@orb/contracts/assets` — the content-addressed asset WIRE: the upload `kind` axis, the upload POST
// response shape, and the `/blob/<hash>` route contract.
// Assets are per-user and owner-gated; the 64-hex hash is NOT a capability. The `/blob/:hash` route is
// app-gated: the caller resolves from the session cookie, never served on hash alone.

import type { AssetId, CharacterId, ChatId, GalleryItemId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { APNG_MIME, SNIFFED_IMAGE_MIMES } from "@orb/kit/image-sniff";
import { readOwnKey } from "@orb/kit/objects";
import { z } from "zod";
import type { Principal } from "#identity";
import { pageDirectionShape } from "#rpc";

export type { SeedCharacterGallery, StoreSeedCharacterAvatar, StoreSeedPersonaAvatar } from "./seed-art.ts";
export type { SeededPlateAsset, StoreSeedPlate } from "./seed-plate.ts";

/** The kinds of binary we content-address. `card` = a character-card PNG (also the avatar); `avatar` =
 *  a persona avatar; `export` = a future generated export (unwired in v1); `generated` = a model-generated
 *  image from a chat turn; `gallery` = a curated gallery image; `attachment` = a user-attached chat image, video
 *  (mp4/webm/gif), recording (wav/mp3) or file (pdf/text); `document` = a databank source document's original bytes; `background` = a user-uploaded
 *  decorative app background (pinned by the `appearance.backgroundAssetId` JSON field, GC-rooted
 *  via the settings live-source scan, NOT an FK column); `plugin` = an installed plugin's bundle bytes.
 *  The db `asset_kinds.kind` enum derives from this tuple. An asset holds one kind per use (D350). */

export const ASSET_KINDS = ["card", "avatar", "export", "generated", "gallery", "attachment", "document", "background", "plugin"] as const;

export const assetKindSchema = z.enum(ASSET_KINDS);

export type AssetKind = z.infer<typeof assetKindSchema>;

/** Only portrait assets contribute image vectors and generated captions to Corpus. */
export const EMBEDDABLE_ASSET_KINDS = ["avatar"] as const satisfies readonly AssetKind[];

/** The media a stored blob's bytes can be, told by their signature: a raster image, an MP4 or WebM video, a WAV or MP3
 *  recording, a PDF, a ZIP container, or UTF-8 text. */
const ASSET_MEDIA = ["image", "video", "audio", "pdf", "zip", "text"] as const;
export type AssetMedia = (typeof ASSET_MEDIA)[number];

/** The media each kind's consumers render. The store keeps a blob of a kind only when its bytes are one of them,
 *  whatever type the file claims and whoever stores it. A plugin's bundle is a ZIP and its bundle assets are images;
 *  `export` is unwired, so nothing is stored as one. */
export const ASSET_KIND_MEDIA = {
  card: ["image"],
  avatar: ["image"],
  export: [],
  generated: ["image"],
  gallery: ["image"],
  attachment: ["image", "video", "audio", "pdf", "text"],
  document: ["pdf", "zip", "text"],
  background: ["image", "video"],
  plugin: ["zip", "image"],
} as const satisfies Readonly<Record<AssetKind, readonly AssetMedia[]>>;

export const MP4_MIME = "video/mp4";
export const WEBM_MIME = "video/webm";
export const WAV_MIME = "audio/wav";
export const MP3_MIME = "audio/mpeg";
/** The recording types the store keeps, each verified by its signature: the two every chat wire that takes audio reads. */
export const STORED_AUDIO_MIMES = [WAV_MIME, MP3_MIME] as const;
export const PDF_MIME = "application/pdf";
export const PLAIN_TEXT_MIME = "text/plain";

// Other spellings browsers and OS type tables give the same recordings (a `.wav` is often `audio/x-wav`).
const MIME_ALIASES = {
  "audio/x-wav": WAV_MIME,
  "audio/wave": WAV_MIME,
  "audio/vnd.wave": WAV_MIME,
  "audio/mp3": MP3_MIME,
  "audio/x-mp3": MP3_MIME,
  "audio/x-mpeg": MP3_MIME,
} as const satisfies Readonly<Record<string, string>>;

/** A reported media type under the one spelling the store keeps: the composer's gate and the upload door both read this. */
export function canonicalMimeOf(type: string): string {
  return readOwnKey(MIME_ALIASES, type.toLowerCase()) ?? type;
}

/** The attachment types a chat composer offers only where the room's route sends them: pictures and video are offered
 *  everywhere, and a model that cannot see one drops it with a warning. */
export const CARRIED_ONLY_ATTACHMENT_TYPES = [WAV_MIME, MP3_MIME, PDF_MIME, PLAIN_TEXT_MIME] as const;
export type CarriedOnlyAttachmentType = (typeof CARRIED_ONLY_ATTACHMENT_TYPES)[number];

/** The stored types the blob route serves inline: the images the store accepts by signature, animated PNG, and the two
 *  video containers. A stored type is served inline only when it equals one of these exactly; every other type
 *  downloads as an attachment. A recording is not among them: an `<audio>` element plays the downloaded bytes, since
 *  `nosniff` blocks only script and style loads. */
export const INLINE_SERVED_MIMES = [...SNIFFED_IMAGE_MIMES, APNG_MIME, MP4_MIME, WEBM_MIME] as const;
export type InlineServedMime = (typeof INLINE_SERVED_MIMES)[number];

// Whether every blob of the kind is a picture.
function isPictureAssetKind(kind: AssetKind): boolean {
  const media: readonly AssetMedia[] = ASSET_KIND_MEDIA[kind];
  return media.length > 0 && media.every((medium) => medium === "image");
}

// The stored types of a picture: the images the store accepts by signature, and animated PNG.
const PICTURE_MIMES: readonly string[] = [...SNIFFED_IMAGE_MIMES, APNG_MIME];

/** Whether a stored asset is a picture an avatar may point at: one of a picture kind, or one of a kind that also admits
 *  images stored as one of the image types an avatar upload accepts (PNG, JPEG, GIF, WebP, animated PNG). The upload
 *  door stores that type only after the bytes' signature matched it.
 *
 *  @remarks
 *  An asset holds a kind for each use, so a picture first stored as a chat attachment and later as an avatar holds
 *  both; any one picture use makes it a picture. The image header is not enough: an AVIF file is an MP4-family
 *  container, so the store keeps it as a video under a `video/mp4` claim, and its header still reads as an image. */
export function isPictureAsset(asset: { readonly kinds: readonly AssetKind[]; readonly mime: string }): boolean {
  return asset.kinds.some((kind) => {
    const media: readonly AssetMedia[] = ASSET_KIND_MEDIA[kind];
    return isPictureAssetKind(kind) || (media.includes("image") && PICTURE_MIMES.includes(asset.mime));
  });
}

/** The kinds `POST /api/assets/upload` serves: each has a client door that uploads it there. Every other kind enters
 *  through its own door (card import, the databank upload, plugin install, the server's own writers). */
export const ASSET_UPLOAD_KINDS = ["avatar", "gallery", "background", "attachment"] as const satisfies readonly AssetKind[];

/** Why the store refused a file: its bytes are not the type it claims, an image-only kind got bytes that are not an
 *  image, another kind got bytes of a medium it does not render, or it is over the size cap. */
export const ASSET_UPLOAD_REFUSAL_CODES = {
  contentRejected: "asset_content_rejected",
  notAnImage: "asset_not_an_image",
  wrongMedia: "asset_wrong_media",
  tooLarge: "asset_too_large",
} as const;
export type AssetUploadRefusalCode = (typeof ASSET_UPLOAD_REFUSAL_CODES)[keyof typeof ASSET_UPLOAD_REFUSAL_CODES];

/** A stored reference column whose value cannot be measured, so the asset it may hold is not treated as unreferenced. */
export const ASSET_REFS_UNMEASURABLE_OP_CODE = "asset_refs_unmeasurable";

// The variant kinds `/api/blob/:hash` can produce. `icon` (an omitted `?v=` defaults to it) is the
//  width-only ladder for round/square avatar chrome. `portrait` is the 2:3 smart-cropped, face-safe
//  variant for VN/portrait immersive modes. `banner` is the 3:1 smart-cropped variant for header art —
//  a genuinely different crop, never a CSS stretch.
const VARIANT_KINDS = ["icon", "portrait", "banner"] as const;

export const variantKindSchema = z.enum(VARIANT_KINDS);

export type VariantKind = z.infer<typeof variantKindSchema>;

/** The app route prefix that serves a content-addressed blob. App-gated: the served response is
 *  `Cache-Control: private, immutable` — a per-user cache, never `public`. */
export const BLOB_ROUTE = "/api/blob";

/** The URL the client uses to fetch a blob: `/api/blob/<hash>`. */
export function blobUrl(hash: string): string {
  return `${BLOB_ROUTE}/${hash}`;
}

/** The URL for the `icon` (width-only, any-aspect) variant — the round/square avatar chrome's own rung.
 *  `?v=` is omitted because `icon` is the route's default variant kind; `width` is snapped SERVER-side to
 *  the fixed `BLOB_WIDTHS` ladder, so an off-rung ask is served at the next rung up rather than minting a
 *  new cache entry. Ask for the DEVICE pixels (the CSS box × the DPR you want to be sharp at), never the
 *  CSS box: a 24px avatar asking for 24 is blurry on every retina display. */
export function blobIconUrl(hash: string, width: number): string {
  return `${BLOB_ROUTE}/${hash}?w=${width}`;
}

/** The URL for the `portrait` (2:3 smart-cropped) variant. A sibling to {@link blobUrl}, not an option
 *  bag on it — existing avatar call sites pass a bare hash and must stay untouched. */
export function blobPortraitUrl(hash: string, width: number): string {
  return `${BLOB_ROUTE}/${hash}?v=portrait&w=${width}`;
}

/** The URL for the `banner` (3:1 smart-cropped) variant. */
export function blobBannerUrl(hash: string, width: number): string {
  return `${BLOB_ROUTE}/${hash}?v=banner&w=${width}`;
}

/** The response from `POST /api/assets/upload` — the persisted asset's identity. No `ownerId` on the
 *  wire — the uploader already owns it; the server stamps it from the `Principal`. */
export interface StoredAsset {
  assetId: AssetId;
  hash: string;
  /** `false` if an index ROW for these bytes already existed (within-user content-addressed dedup, D21).
   *  The row, not the blob: a store that finds the blob already on disk but writes the missing row (crash
   *  recovery) is a creation — that is the flag the `asset.created` emit rides on. */
  created: boolean;
}

/** An `asset_…` TypeID at a request boundary — validates shape AND prefix (`typeIdSchema`). */
export const assetIdSchema = typeIdSchema(ID_PREFIX.asset) satisfies z.ZodType<AssetId>;
/** A `character_…` TypeID — the gallery `subjectCharacterId` association ref. */
export const characterIdSchema = typeIdSchema(ID_PREFIX.character) satisfies z.ZodType<CharacterId>;

/** The sha-256 hex digest length the CAS emits — 32 bytes, two hex chars each. */
const CAS_HASH_HEX_LENGTH = 64;

/** Parses {@link StoredAsset} — the client `uploadAsset` helper's response-boundary validator.
 *
 *  The width matches what the producer emits: `infra/storage/cas.ts` always returns a 64-char sha-256 hex.
 *  This is a RESPONSE validator over our own server's reply, not an input boundary — the width buys a louder
 *  failure if the reply ever stops being what the CAS promises, nothing more. */
export const storedAssetSchema = z.strictObject({
  assetId: assetIdSchema,
  hash: z.string().length(CAS_HASH_HEX_LENGTH),
  created: z.boolean(),
}) satisfies z.ZodType<StoredAsset>;
/** The body of a refused `POST /api/assets/upload` (415 wrong contents, 413 over the cap): the reason the
 *  person can act on, worded to follow "Couldn't upload <file>:", and the code the server always sends with it. */
export const assetUploadRefusalSchema = z.strictObject({ error: z.string().min(1), reason: z.enum(ASSET_UPLOAD_REFUSAL_CODES).optional() });
export type AssetUploadRefusal = z.infer<typeof assetUploadRefusalSchema>;

/** A `gallery_item_…` TypeID — the gallery v2 curation row id. */
export const galleryItemIdSchema = typeIdSchema(ID_PREFIX.galleryItem) satisfies z.ZodType<GalleryItemId>;

/** Keyset page-size bounds (shared by `listOwned` + `listGallery`). */
const ASSET_LIST_LIMIT_MIN = 1;
export const ASSET_LIST_LIMIT_MAX = 100;

/** One row of the owned-asset grid. `(uploadedAt, id)` is the keyset cursor. `animated` lets the grid
 *  render the ORIGINAL for GIF/APNG/animated-WebP instead of a `?w=` variant that would freeze-frame it.
 */
export interface AssetListItem {
  readonly assetId: AssetId;
  readonly hash: string;
  /** Every kind the asset is used as, in the order of `ASSET_KINDS`. */
  readonly kinds: readonly AssetKind[];
  readonly mime: string;
  readonly uploadedAt: number;
  readonly animated: boolean;
}

export const assetListItemSchema = z.strictObject({
  assetId: assetIdSchema,
  hash: z.string(),
  kinds: z.array(assetKindSchema).readonly(),
  mime: z.string(),
  uploadedAt: z.number(),
  animated: z.boolean(),
}) satisfies z.ZodType<AssetListItem>;

/** The keyset position after one owned asset: the previous page's last `(uploadedAt, assetId)`. One object,
 *  because a tRPC infinite query carries exactly one `cursor`. */
const ownedAssetCursorSchema = z.strictObject({
  uploadedAt: z.int(),
  assetId: assetIdSchema,
});
export type OwnedAssetCursor = z.infer<typeof ownedAssetCursorSchema>;

/** `listOwned` wire params. `kinds` keeps the assets used as any one of them. `galleryCandidatesFor` narrows to the
 *  caller's images not already in that character's gallery (the add-picker's read); it filters inside the owner scope
 *  and never widens it. */
export const listOwnedParamsSchema = z.strictObject({
  kinds: z.array(assetKindSchema).min(1).readonly().optional(),
  limit: z.int().min(ASSET_LIST_LIMIT_MIN).max(ASSET_LIST_LIMIT_MAX),
  galleryCandidatesFor: characterIdSchema.optional(),
  cursor: ownedAssetCursorSchema.optional(),
  ...pageDirectionShape,
});
export type ListOwnedParams = z.infer<typeof listOwnedParamsSchema>;

/** `adoptAsBackground` wire params: one asset the caller owns, to be recorded as used for a background. */
export const adoptAsBackgroundParamsSchema = z.strictObject({ assetId: assetIdSchema });
export type AdoptAsBackgroundParams = z.infer<typeof adoptAsBackgroundParamsSchema>;

/** `addToGallery` wire params. Owner-only: the asset and — when given — the subject character must
 *  both be owned by the actor; enforced server-side. */
export const galleryAddParamsSchema = z.strictObject({
  assetId: assetIdSchema,
  subjectCharacterId: characterIdSchema.optional(),
});
export type GalleryAddParams = z.infer<typeof galleryAddParamsSchema>;

/** The gallery's date orders over `createdAt`. No name order exists: a gallery item stores no name. */
export const GALLERY_SORTS = ["newest", "oldest"] as const;
export type GallerySort = (typeof GALLERY_SORTS)[number];
/** The order a `listGallery` read that names none returns. */
export const DEFAULT_GALLERY_SORT: GallerySort = "newest";

/** The keyset position after one gallery row: the previous page's last `(createdAt, galleryItemId)`. One
 *  object, because a tRPC infinite query carries exactly one `cursor`. */
const galleryCursorSchema = z.strictObject({
  createdAt: z.int(),
  galleryItemId: galleryItemIdSchema,
});
export type GalleryCursor = z.infer<typeof galleryCursorSchema>;

/** `listGallery` wire params. `subjectCharacterId` omitted = the whole gallery. `chatId` narrows to the
 *  pictures generated in that room; it filters inside the owner scope and never widens it. `sort` omitted =
 *  {@link DEFAULT_GALLERY_SORT}; a `cursor` continues the same sort it was read under. */
export const galleryListParamsSchema = z.strictObject({
  subjectCharacterId: characterIdSchema.optional(),
  chatId: (typeIdSchema(ID_PREFIX.chat) satisfies z.ZodType<ChatId>).optional(),
  limit: z.int().min(ASSET_LIST_LIMIT_MIN).max(ASSET_LIST_LIMIT_MAX),
  sort: z.enum(GALLERY_SORTS).optional(),
  cursor: galleryCursorSchema.optional(),
  ...pageDirectionShape,
});
export type GalleryListParams = z.infer<typeof galleryListParamsSchema>;

/** One curated gallery item. `hash`/`animated` are joined from the `assets` row (owner derives
 *  through that FK — no stamped owner column).
 */
export interface GalleryItemView {
  readonly galleryItemId: GalleryItemId;
  readonly hash: string;
  readonly animated: boolean;
  readonly createdAt: number;
}

export const galleryItemViewSchema = z.strictObject({
  galleryItemId: galleryItemIdSchema,
  hash: z.string(),
  animated: z.boolean(),
  createdAt: z.number(),
}) satisfies z.ZodType<GalleryItemView>;

// A message body stores its images as `asset:<id>` refs, but the blob route is keyed by hash, so the
// client resolves id → hash to build `blobUrl(hash)`.

/** `resolveBlobRefs` wire params — the asset ids a rendered message body references. Bounded to avoid
 *  an unbounded `IN (…)`. */
export const resolveBlobRefsParamsSchema = z.strictObject({
  assetIds: z.array(assetIdSchema).max(ASSET_LIST_LIMIT_MAX),
});

/** One resolved reference: the `(assetId, hash, mime)` identity slice plus the stored pixel dimensions.
 *  Only the caller's own assets come back; a foreign/gone id is simply absent (no leak). `mime` rides so
 *  the render side can pick the element (`video/*` → a native `<video>`, everything else `<img>`) without
 *  a second lookup — the same asset-owned media-kind fact the provider wire classifies on.
 *
 *  The identity slice DERIVES rather than re-spelling `assetId`/`hash`/`mime`; the dimensions are declared
 *  here because only THIS projection needs them (the grid sizes its own tiles). */
export type AssetBlobRef = Pick<AssetListItem, "assetId" | "hash" | "mime"> & {
  /** Header-parsed intrinsic size, stored at upload — the render side reserves the true box with
   *  it BEFORE the bytes arrive. `null` when the asset is not an image, its header was unparseable, or its
   *  row predates the dimension columns: the renderer falls back to its placeholder aspect. */
  readonly width: number | null;
  readonly height: number | null;
};

export const assetBlobRefSchema = assetListItemSchema.pick({ assetId: true, hash: true, mime: true }).extend({
  width: z.number().nullable(),
  height: z.number().nullable(),
}) satisfies z.ZodType<AssetBlobRef>;

/** `resolveChatBlobRefs` wire params — the chat-scoped sibling of {@link resolveBlobRefsParamsSchema}
 *  so a co-participant (not just the owner) can render an inline attachment. The server resolves a pair
 *  only when the asset is structurally referenced in that chat AND both parties are present participants. */
export const resolveChatBlobRefsParamsSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  assetIds: z.array(assetIdSchema).max(ASSET_LIST_LIMIT_MAX),
});

// ── The `assets-fsck` workload's terminal result: a workload's result shape is authored by the OWNING domain. ──

/** The read-only integrity walk's three fault counts and what it covered — the REPORT is the product of the run.
 *  A run stored before the scanned counts existed carries neither. */
export interface FsckReport {
  readonly scannedRows?: number;
  readonly scannedBlobs?: number;
  readonly danglingRows: number;
  readonly corruptBlobs: number;
  readonly orphanBlobs: number;
}

export const fsckReportSchema = z.strictObject({
  scannedRows: z.number().exactOptional(),
  scannedBlobs: z.number().exactOptional(),
  danglingRows: z.number(),
  corruptBlobs: z.number(),
  orphanBlobs: z.number(),
}) satisfies z.ZodType<FsckReport>;

// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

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

/** The owner-gated byte read's answer — the CAS bytes + the stored mime of the caller's OWN asset.
 *  Distinct from `loadAssetBytes`' bare `Uint8Array | null` (the un-principal indexer read, D20). */
export interface OwnedAssetBytes {
  readonly bytes: Uint8Array;
  readonly mime: string;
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

/** An asset's owner, CAS hash and mime, resolved by row id alone. */
export interface AssetCasRef {
  /** Every kind the asset is used as. */
  readonly kinds: readonly AssetKind[];
  readonly ownerId: UserId;
  readonly hash: string;
  readonly mime: string;
}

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

/** Joins an owned picture to its owner's gallery under the subject character. */
export type ImageryGalleryAdd = (owner: Principal, assetId: AssetId, subjectCharacterId: CharacterId) => Promise<void>;

/** Best-effort reap of assets a deleted owner row may have orphaned. */
export type ReapAssetsOp = (assetIds: readonly AssetId[]) => Promise<void>;

/** Roster-avatar reference check, never a hash-to-owner oracle: the asset's owner only if the hash is an avatar
 *  or attachment the caller may render in a shared chat, and that owner is present and enabled there (the room's
 *  pinned persona's avatar excepted); `undefined` otherwise. */
export type LoadCoParticipantOwnerOp = (callerId: UserId, hash: string) => Promise<UserId | undefined>;

/** The chat-scoped render resolver: the `(assetId, hash)` pairs among `assetIds` the caller may render in `chatId`
 *  (a structural `message_assets` reference, owner present and enabled, caller present). */
export type LoadChatAssetRefsOp = (callerId: UserId, chatId: ChatId, assetIds: readonly AssetId[]) => Promise<readonly AssetBlobRef[]>;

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

/** The owner's assets one character's gallery already holds: the gallery-candidate filter of `listOwned` leaves them
 *  out. A read: it writes nothing. A character that is not the owner's holds none. */
export type GalleryHeldAssetIds = (args: { readonly ownerId: UserId; readonly characterId: CharacterId }) => Promise<readonly AssetId[]>;

/** Which of these content hashes one character's gallery already holds: the key {@link ImportGalleryImage} dedups by.
 *  A read: it writes nothing. A character that is not the owner's holds none. */
export type HeldGalleryHashes = (args: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
  readonly hashes: readonly string[];
}) => Promise<ReadonlySet<string>>;
