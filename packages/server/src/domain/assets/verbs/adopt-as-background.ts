// verb: adoptAsBackground — record that an asset the caller already owns is used as a background, and hand back the
// identity a library entry needs. The settings write refuses a background entry whose asset is not used as one (D350), so
// a gallery or generated picture becomes pickable here without a second upload. Owner-scoped in the read: a foreign or
// missing id answers the same not-found. The bytes must be a medium a background renders, as at every store.

import type { AssetBlobRef } from "@orb/contracts/assets";
import { AssetNotFoundError } from "../contract/errors.ts";
import type { AssetsContext, AssetsService } from "../contract/service.ts";
import { addAssetKinds, selectOwnedAssetRefs } from "../persistence/queries.ts";
import { assertKindAdmits } from "../substrate/mime.ts";

export function createAdoptAsBackground(ctx: AssetsContext): AssetsService["adoptAsBackground"] {
  return async ({ principal, assetId }): Promise<AssetBlobRef> => {
    const [ref] = await selectOwnedAssetRefs(ctx.db, principal.userId, [assetId]);
    if (ref === undefined) {
      throw new AssetNotFoundError(assetId);
    }
    assertKindAdmits(await ctx.cas.read(principal.userId, ref.hash), "background");
    await addAssetKinds(ctx.db, assetId, ["background"]);
    return ref;
  };
}
