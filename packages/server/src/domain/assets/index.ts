// FRONT DOOR: the only legal external import; re-exports the public surface. `StoredAsset`/`AssetKind` live
// in `@orb/contracts/assets` instead; maintenance/DR verb param types are domain-internal (contract/maintenance.ts).

export type { BackgroundStoreDeps } from "./contract/background-store.ts";
export type { ChatAssetOpsDeps } from "./contract/chat-asset-ops.ts";
export { AssetContentRejectedError } from "./contract/errors.ts";
export type { ImportAssetPort } from "./contract/import-store.ts";
export type { MaterializeBackgroundDeps } from "./contract/materialize.ts";
export type { SeedAvatarOps } from "./contract/seed-art.ts";
export type { AssetsAssemblyContext, AssetsService, AssetsWorkloadDeps } from "./contract/service.ts";
export { createAssetExistsSql, createAssetHashes } from "./persistence/chat-reads.ts";
export { createLoadAssetRefHolders, createLoadHashHolders } from "./persistence/room-art-reads.ts";
export { createAssetsService } from "./service.ts";
export {
  ASSET_UPLOAD_KINDS,
  assetBlobRefSchema,
  assetListItemSchema,
  galleryItemViewSchema,
  resolveBlobRefsParamsSchema,
  resolveChatBlobRefsParamsSchema,
} from "./substrate/index.ts";
export { readTornAsMiss } from "./substrate/torn-entry.ts";
export { createAdmitsAvatar } from "./verbs/admits-avatar.ts";
export { createAssetEmbeddingReads } from "./verbs/asset-embedding-reads.ts";
export { createBackgroundStore } from "./verbs/background-store.ts";
export { createChatAssetOps } from "./verbs/chat-asset-ops.ts";
// The assets portability halves — entry root composes these into their PortableEntity descriptors.
// Not on AssetsService — a bundle descriptor, not the core path.
export { createExportAssets } from "./verbs/export-assets.ts";
export { createGeneratedAssetStore, createStoreGeneratedImage } from "./verbs/generated-store.ts";
export { createImportAsset } from "./verbs/import-asset.ts";
export { createImportOwnedAsset } from "./verbs/import-owned.ts";
export { createImportAvatarStore } from "./verbs/import-store.ts";
export { createMaterializeBackground } from "./verbs/materialize-background.ts";
export { createPluginAssetReads } from "./verbs/plugin-reads.ts";
export { createSeedAvatarOps, createSeedPlateStore } from "./verbs/seed-art.ts";
export { createStoreInlineReplyImage } from "./verbs/store-inline-reply-image.ts";
export { createAssetsWorkloadContributions } from "./workload-contributions.ts";
