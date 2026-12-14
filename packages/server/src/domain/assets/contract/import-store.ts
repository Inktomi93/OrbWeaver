import type { AssetId } from "@orb/kit/ids";
import type { StoreAvatarAsset, StoreParams } from "#src/ports/assets.ts";

export interface ImportAssetPort {
  readonly store: StoreAvatarAsset;
}
export type StoreImportedAvatar = (params: Pick<StoreParams, "bytes" | "mime">) => Promise<AssetId>;
