// The one mint of an `OwnedAsset`: the owner-scoped asset read's answer, paired with the owner it was asked for, so the
// owned-background guard tests exactly the asset and owner that read admitted.

import type { AssetId, UserId } from "@orb/kit/ids";
import type { ChatContext } from "../contract/context.ts";
import type { OwnedAsset } from "../contract/owner-reads.ts";

/** `assetId` as `ownerId`'s own asset, or null when the owner-scoped read does not return it. */
export async function resolveOwnedAsset(
  filterOwnedAssetIds: ChatContext["filterOwnedAssetIds"],
  ownerId: UserId,
  assetId: AssetId,
): Promise<OwnedAsset | null> {
  const owned = await filterOwnedAssetIds(ownerId, [assetId]);
  return owned.includes(assetId) ? ({ ownerId, assetId } as OwnedAsset) : null;
}
