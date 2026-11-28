// domain/assets — composition root: wires the verbs over the DI bundle (zero logic). Injects no guard
// (every surface is ownership-scoped off principal.userId, never admin/owner-gated). Maintenance/DR verbs
// (backfillAvatars, collectGarbage, reapIfOrphan, fsck, rebuildFromTree) run over the asset-ref registry
// (persistence/asset-refs.ts — the one list of asset-bearing columns) so a new asset-bearing FK cannot
// silently become GC-eligible; a new asset-bearing column must join that list.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AssetsContext, AssetsService } from "./contract/service.ts";
import { createAddToGallery } from "./verbs/add-to-gallery.ts";
import { createAdoptAsBackground } from "./verbs/adopt-as-background.ts";
import { createAssetCasRefById } from "./verbs/asset-cas-ref-by-id.ts";
import { createBackfillAvatars } from "./verbs/backfill-avatars.ts";
import { createCollectGarbage } from "./verbs/collect-garbage.ts";
import { createFsck } from "./verbs/fsck.ts";
import { createGetMetadata } from "./verbs/get-metadata.ts";
import { createListGallery } from "./verbs/list-gallery.ts";
import { createListImageAssetIds } from "./verbs/list-image-asset-ids.ts";
import { createListOwned } from "./verbs/list-owned.ts";
import { createLoadAssetBytes } from "./verbs/load-asset-bytes.ts";
import { createReadOwnedAssetBytes } from "./verbs/read-owned-asset-bytes.ts";
import { createReapIfOrphan } from "./verbs/reap-if-orphan.ts";
import { createRebuildFromTree } from "./verbs/rebuild-from-tree.ts";
import { createRemoveFromGallery } from "./verbs/remove-from-gallery.ts";
import { createResolveChatAssetRefs } from "./verbs/resolve-chat-asset-refs.ts";
import { createOwnedAssetIdsByHash, createResolveOwnedAssetRefs } from "./verbs/resolve-owned-asset-refs.ts";
import { createResolveVariant } from "./verbs/resolve-variant.ts";
import { createStore } from "./verbs/store.ts";

export function createAssetsService(input: DbAssemblyInput<AssetsContext>): AssetsService {
  const ctx: AssetsContext = { ...input, db: databaseForOwner(input.db) };
  const getMetadata = createGetMetadata(ctx);
  return {
    store: createStore(ctx),
    getMetadata,
    resolveVariant: createResolveVariant(ctx, { getMetadata }),
    loadAssetBytes: createLoadAssetBytes(ctx),
    readOwnedAssetBytes: createReadOwnedAssetBytes(ctx),
    assetCasRefById: createAssetCasRefById(ctx),
    listImageAssetIds: createListImageAssetIds(ctx),
    listOwned: createListOwned(ctx),
    adoptAsBackground: createAdoptAsBackground(ctx),
    addToGallery: createAddToGallery(ctx),
    removeFromGallery: createRemoveFromGallery(ctx),
    listGallery: createListGallery(ctx),
    resolveOwnedAssetRefs: createResolveOwnedAssetRefs(ctx),
    ownedAssetIdsByHash: createOwnedAssetIdsByHash(ctx),
    resolveChatAssetRefs: createResolveChatAssetRefs(ctx),
    backfillAvatars: createBackfillAvatars(ctx),
    collectGarbage: createCollectGarbage(ctx),
    reapIfOrphan: createReapIfOrphan(ctx),
    fsck: createFsck(ctx),
    rebuildFromTree: createRebuildFromTree(ctx),
  };
}
