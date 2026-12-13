import type { ImageryGalleryAdd } from "@orb/contracts/assets";
import type { GalleryService } from "../contract/service.ts";

export function createImageryGalleryAdd(addToGallery: GalleryService["addToGallery"]): ImageryGalleryAdd {
  return async (owner, assetId, subjectCharacterId) => {
    await addToGallery({ principal: owner, assetId, subjectCharacterId });
  };
}
