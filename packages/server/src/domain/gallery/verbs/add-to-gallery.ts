// verb: addToGallery — gallery v2 (§1.3). Curate an owned asset into the gallery, optionally as a
// character's subject. Owner-only posture (§1.3 `can()`): the asset MUST be owned by the actor (the
// assetId-keyed owner gate `ownedAssetForGallery`); the subject character, when given, must also be owned
// (`assertCharacterOwned`) — a gallery row must never reference another user's asset or character. Upsert-guarded on the subject: a duplicate add returns the existing item
// (idempotent) — for the un-charactered add too, which needs its own partial unique index because SQLite
// treats NULL subjects as distinct (`persistence/queries.ts#insertGalleryItem` owns the mechanics).
// Deterministic via the injected `newGalleryItemId`/`now`.

import type { GalleryItemView } from "@orb/contracts/assets";
import { DomainNotFoundError } from "@orb/kit/errors";
import { GalleryItemNotFoundError } from "../contract/errors.ts";
import type { GalleryAddParams } from "../contract/params.ts";
import type { GalleryContext, GalleryService } from "../contract/service.ts";
import { galleryItemViewById, insertGalleryItem, ownedAssetForGallery } from "../persistence/queries.ts";

export function createAddToGallery(ctx: GalleryContext): GalleryService["addToGallery"] {
  return async ({ principal, assetId, subjectCharacterId }: GalleryAddParams): Promise<GalleryItemView> => {
    // Leak-free: missing / not-yours collapse into NOT_FOUND.
    const owned = await ownedAssetForGallery(ctx.db, principal.userId, assetId);
    if (owned === undefined) {
      throw new DomainNotFoundError({ kind: "asset", id: assetId });
    }
    if (subjectCharacterId !== undefined) {
      const characterOwned = await ctx.assertCharacterOwned(principal.userId, subjectCharacterId);
      if (!characterOwned) {
        throw new DomainNotFoundError({ kind: "character", id: subjectCharacterId });
      }
    }
    const galleryItemId = await insertGalleryItem(ctx.db, {
      id: ctx.newGalleryItemId(),
      assetId,
      subjectCharacterId,
      now: ctx.now(),
    });
    const view = await galleryItemViewById(ctx.db, principal.userId, galleryItemId);
    if (view === undefined) {
      // REACHABLE, not "Unreachable" (the same shape as the background guard): `insertGalleryItem` and this
      // re-read are two separate statements with no transaction between them, so a concurrent
      // `removeFromGallery`/asset-delete on THIS SAME item — or the CASCADE off the asset row — can land in
      // the gap and make the re-read empty. No unique/partial index on `gallery_items` can do this on its
      // own: `insertGalleryItem` already resolved both conflict targets (`gallery_items_asset_subject_unique`,
      // `gallery_items_asset_unsubjected_unique`) internally and only returns an id it confirmed exists at
      // that point (its own "row missing after upsert conflict" throw guards THAT read). The item is simply
      // gone by the time we look again — the domain's existing leak-free NOT_FOUND, not a 500.
      throw new GalleryItemNotFoundError(galleryItemId);
    }
    return view;
  };
}
