import type { ImageryGalleryAdd } from "#src/ports/assets.needs.ts";
import type { GalleryService } from "../contract/service.ts";

export function createImageryGalleryAdd(addToGallery: GalleryService["addToGallery"]): ImageryGalleryAdd {
  return async (owner, assetId, subjectCharacterId) => {
    await addToGallery({ principal: owner, assetId, subjectCharacterId });
  };
}
