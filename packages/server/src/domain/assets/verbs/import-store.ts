// Imported PNG art has already been decoded by the card parser; retain its existing false-magic policy.
import type { Principal } from "@orb/contracts/identity";
import type { ImportAssetPort, StoreImportedAvatar } from "../contract/import-store.ts";

/** `automationDepth` is the cascade depth the stored art's `asset.created` carries: 0 for a person's upload, the child
 *  depth for a plugin's ingest. */
export function createImportAvatarStore(principal: Principal, store: ImportAssetPort["store"], automationDepth: number): StoreImportedAvatar {
  return async ({ bytes, mime }): ReturnType<StoreImportedAvatar> =>
    (await store({ principal, bytes, kind: "avatar", mime, enforceMagic: false, automationDepth })).assetId;
}
