// FRONT DOOR: the only legal external import. The gallery sits above character in the entities tier: it curates the
// owner's stored assets, optionally as a character's subject, and reaches the store and character only through ops.

export type { GalleryAssemblyContext, GalleryService, GalleryWorkloadAssemblyDeps } from "./contract/service.ts";
export { createGalleryService } from "./service.ts";
// The gallery portability halves — the entry root composes them into the gallery's PortableEntity descriptor.
export { createExportGallery } from "./verbs/export-gallery.ts";
export { createImageryGalleryAdd } from "./verbs/imagery-gallery-add.ts";
export { createImportGallery } from "./verbs/import-gallery.ts";
export { createGalleryHeldAssetIds, createHeldGalleryHashes, createImportGalleryImage } from "./verbs/import-gallery-image.ts";
export { createGalleryWorkloadContributions } from "./workload-contributions.ts";
