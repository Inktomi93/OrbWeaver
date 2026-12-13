// domain/gallery — composition root: wires the verbs over the DI bundle (zero logic).

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { GalleryContext, GalleryService } from "./contract/service.ts";
import { createAddToGallery } from "./verbs/add-to-gallery.ts";
import { createBackfillAvatars } from "./verbs/backfill-avatars.ts";
import { createListGallery } from "./verbs/list-gallery.ts";
import { createRemoveFromGallery } from "./verbs/remove-from-gallery.ts";

export function createGalleryService(input: DbAssemblyInput<GalleryContext>): GalleryService {
  const ctx: GalleryContext = { ...input, db: databaseForOwner(input.db) };
  return {
    addToGallery: createAddToGallery(ctx),
    removeFromGallery: createRemoveFromGallery(ctx),
    listGallery: createListGallery(ctx),
    backfillAvatars: createBackfillAvatars(ctx),
  };
}
