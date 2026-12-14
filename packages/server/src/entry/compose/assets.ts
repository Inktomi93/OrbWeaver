// Composition seam for the assets store and the external-background materialize op. It composes before settings,
// which stores a pasted background URL through `materializeBackground`, so the byte cap and the variant quality come
// from the effective-config cache settings is built over, read live on every call.

import type { ResolveUserEnabled } from "@orb/contracts/identity";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AssetsAssemblyContext, AssetsService, BackgroundStoreDeps, MaterializeBackgroundDeps } from "#domain/assets";
import { createAssetsService, createBackgroundStore, createLoadAssetRefHolders, createLoadHashHolders, createMaterializeBackground } from "#domain/assets";
import { createLoadCharacterAvatars } from "#domain/character";
import { createLoadChatAssetRefs, createLoadCoParticipantOwner } from "#domain/chat";
import { createGalleryHeldAssetIds } from "#domain/gallery";
import { createLoadPersonaAvatars } from "#domain/persona";
import type { ImageAdapter } from "#infra/image";
import type { Cas, VariantCache } from "#infra/storage";
import type { MaterializeBackgroundOp } from "#src/ports/settings.needs.ts";
import { minter } from "../contract/minter.ts";

export interface AssetsComposeDeps {
  readonly db: DatabaseHandle;
  readonly cas: Cas;
  readonly variants: VariantCache;
  readonly imageAdapter: ImageAdapter;
  readonly emit: AssetsAssemblyContext["emit"];
  readonly now: Clock;
  readonly idSource: IdSource;
  /** The disabled-account read the co-participant art gate narrows each room's consent set with. */
  readonly resolveUserEnabled: ResolveUserEnabled;
  readonly fetchImpl: MaterializeBackgroundDeps["fetchImpl"];
  /** LIVE effective per-image byte cap (the background materialize belt reads it per download). */
  readonly maxImageBytes: NonNullable<BackgroundStoreDeps["maxBytes"]>;
  /** LIVE effective image-variant quality, folded into the variant cache key so a retune regenerates. */
  readonly imageVariantQuality: NonNullable<AssetsAssemblyContext["imageVariantQuality"]>;
}

export interface AssetsComposeResult {
  readonly assets: AssetsService;
  /** The store's DI bundle, which the portability descriptor's assets halves close over. */
  readonly assetsCtx: AssetsAssemblyContext;
  readonly materializeBackground: MaterializeBackgroundOp<AbortSignal>;
}

export function buildAssets(deps: AssetsComposeDeps): AssetsComposeResult {
  const { db } = deps;
  const assetsCtx: AssetsAssemblyContext = {
    db,
    cas: deps.cas,
    variants: deps.variants,
    imageTransform: deps.imageAdapter.transform,
    imageVariantQuality: deps.imageVariantQuality,
    emit: deps.emit,
    now: deps.now,
    newAssetId: minter(ID_PREFIX.asset, deps.idSource),
    galleryHeldAssetIds: createGalleryHeldAssetIds({ db }),
    // Chat's co-participant art gate reads only chat tables; each owner domain supplies its rows through its own op.
    loadCoParticipantOwner: createLoadCoParticipantOwner({
      db,
      resolveUserEnabled: deps.resolveUserEnabled,
      loadHashHolders: createLoadHashHolders(db),
      loadCharacterAvatars: createLoadCharacterAvatars(db),
      loadPersonaAvatars: createLoadPersonaAvatars(db),
    }),
    loadChatAssetRefs: createLoadChatAssetRefs({ db, resolveUserEnabled: deps.resolveUserEnabled, loadAssetRefHolders: createLoadAssetRefHolders(db) }),
  };
  const assets = createAssetsService(assetsCtx);
  // Full public-internet SSRF firewall (ANY_HOST, unconditional public-address pin): this is a user-pasted URL; the
  // image magic-belt and the effective per-image byte cap bound the download.
  const materializeBackground = createMaterializeBackground({
    fetchImpl: deps.fetchImpl,
    storeBackground: createBackgroundStore({ store: (params) => assets.store(params), maxBytes: () => deps.maxImageBytes() }),
    maxBytes: () => deps.maxImageBytes(),
  });
  return { assets, assetsCtx, materializeBackground };
}
