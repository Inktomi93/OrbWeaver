// `@orb/contracts/assets` — the content-addressed asset WIRE: the upload `kind` axis, the upload POST
// response shape, and the `/blob/<hash>` route contract.
// Assets are per-user and owner-gated; the 64-hex hash is NOT a capability. The `/blob/:hash` route is
// app-gated: the caller resolves from the session cookie, never served on hash alone.

import type { AssetId, CharacterId, ChatId, GalleryItemId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { APNG_MIME, SNIFFED_IMAGE_MIMES } from "@orb/kit/image-sniff";
import { readOwnKey } from "@orb/kit/objects";
import { z } from "zod";
import { pageDirectionShape } from "#rpc";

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

/** Why the store refused a file: its bytes are not the type it claims, an image-only kind got bytes that are not an
 *  image, another kind got bytes of a medium it does not render, or it is over the size cap. */
export const ASSET_UPLOAD_REFUSAL_CODES = {
  contentRejected: "asset_content_rejected",
  notAnImage: "asset_not_an_image",
  wrongMedia: "asset_wrong_media",
  tooLarge: "asset_too_large",
} as const;
export type AssetUploadRefusalCode = (typeof ASSET_UPLOAD_REFUSAL_CODES)[keyof typeof ASSET_UPLOAD_REFUSAL_CODES];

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

// A message body stores its images as `asset:<id>` refs, but the blob route is keyed by hash, so the
// client resolves id → hash to build `blobUrl(hash)`.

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

// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

/** The owner-gated byte read's answer — the CAS bytes + the stored mime of the caller's OWN asset.
 *  Distinct from `loadAssetBytes`' bare `Uint8Array | null` (the un-principal indexer read, D20). */
export interface OwnedAssetBytes {
  readonly bytes: Uint8Array;
  readonly mime: string;
}

/** An asset's owner, CAS hash and mime, resolved by row id alone. */
export interface AssetCasRef {
  /** Every kind the asset is used as. */
  readonly kinds: readonly AssetKind[];
  readonly ownerId: UserId;
  readonly hash: string;
  readonly mime: string;
}

export const fsckReportSchema = z.strictObject({
  scannedRows: z.number().exactOptional(),
  scannedBlobs: z.number().exactOptional(),
  danglingRows: z.number(),
  corruptBlobs: z.number(),
  orphanBlobs: z.number(),
}) satisfies z.ZodType<FsckReport>;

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
