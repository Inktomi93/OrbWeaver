// The owner's own images a background can be made from: pictures used as a gallery image, a generated image or an earlier
// background, newest first, keyset-paged.

import type { AssetKind, OwnedAssetCursor } from "@orb/contracts/assets";
import { ASSET_LIST_LIMIT_MAX } from "@orb/contracts/assets";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createCollectionSurface, createEntityMutation } from "#data";

const OWNED_BACKGROUND_KINDS = ["gallery", "generated", "background"] as const satisfies readonly AssetKind[];

type OwnedPage = inferOutput<Trpc["assets"]["listOwned"]>;

/** The cursor that continues after a page, or `undefined` at the end: the read serves no envelope, so a short page is the last. */
function nextOwnedCursor(page: OwnedPage): OwnedAssetCursor | undefined {
  const last = page.at(-1);
  return page.length < ASSET_LIST_LIMIT_MAX || last === undefined ? undefined : { uploadedAt: last.uploadedAt, assetId: last.assetId };
}

export const useOwnedBackgrounds = createCollectionSurface({
  query: (trpc: Trpc, _params: null) =>
    trpc.assets.listOwned.infiniteQueryOptions({ kinds: [...OWNED_BACKGROUND_KINDS], limit: ASSET_LIST_LIMIT_MAX }, { getNextPageParam: nextOwnedCursor }),
  itemsOf: (page: OwnedPage) => page,
  idOf: (item: OwnedPage[number]) => item.assetId,
});

/** Record an owned image as a background use. The library entry lands through the appearance autosave patch, which owns that
 *  write; this refetches the owned list, whose kinds it just changed. A pick is two writes on purpose: the settings write refuses a
 *  background entry whose asset is not already used as one (D350), so the use lands first. */
export const useAdoptAsBackground = createEntityMutation<inferInput<Trpc["assets"]["adoptAsBackground"]>, inferOutput<Trpc["assets"]["adoptAsBackground"]>>({
  options: (trpc) => trpc.assets.adoptAsBackground.mutationOptions(),
  invalidates: (trpc) => [trpc.assets.listOwned.pathFilter()],
  errorToast: "Couldn't use that image as a background.",
});
