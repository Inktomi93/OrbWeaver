import type { AssetBlobRef, AssetKind, AssetListItem, GalleryItemView } from "@orb/contracts/assets";
import { ASSET_LIST_LIMIT_MAX, assetIdSchema, assetKindSchema, galleryItemIdSchema, MP3_MIME, WAV_MIME } from "@orb/contracts/assets";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** The recording types the store keeps, each verified by its signature: the two every chat wire that takes audio reads. */
export const STORED_AUDIO_MIMES = [WAV_MIME, MP3_MIME] as const;

/** The kinds `POST /api/assets/upload` serves: each has a client door that uploads it there. Every other kind enters
 *  through its own door (card import, the databank upload, plugin install, the server's own writers). */
export const ASSET_UPLOAD_KINDS = ["avatar", "gallery", "background", "attachment"] as const satisfies readonly AssetKind[];

/** A stored reference column whose value cannot be measured, so the asset it may hold is not treated as unreferenced. */
export const ASSET_REFS_UNMEASURABLE_OP_CODE = "asset_refs_unmeasurable";

export const assetListItemSchema = z.strictObject({
  assetId: assetIdSchema,
  hash: z.string(),
  kinds: z.array(assetKindSchema).readonly(),
  mime: z.string(),
  uploadedAt: z.number(),
  animated: z.boolean(),
}) satisfies z.ZodType<AssetListItem>;

export const galleryItemViewSchema = z.strictObject({
  galleryItemId: galleryItemIdSchema,
  hash: z.string(),
  animated: z.boolean(),
  createdAt: z.number(),
}) satisfies z.ZodType<GalleryItemView>;

/** `resolveBlobRefs` wire params — the asset ids a rendered message body references. Bounded to avoid
 *  an unbounded `IN (…)`. */
export const resolveBlobRefsParamsSchema = z.strictObject({
  assetIds: z.array(assetIdSchema).max(ASSET_LIST_LIMIT_MAX),
});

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
