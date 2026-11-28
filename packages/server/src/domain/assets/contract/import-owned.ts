import type { ReadOwnedAssetBytes } from "@orb/contracts/assets";
import type { ResolveHostPrincipalOp } from "@orb/contracts/identity";
import type { AssetId, PluginId, SandboxWireId, UserId } from "@orb/kit/ids";

export interface OwnedAssetImportDeps<T> {
  readonly resolvePrincipal: ResolveHostPrincipalOp;
  readonly readOwnedAssetBytes: ReadOwnedAssetBytes;
  readonly importBytes: (installerUserId: UserId, bytes: Uint8Array, pluginId: PluginId | null, automationDepth: number) => Promise<T>;
}
export interface OwnedAssetImportRequest {
  readonly installerUserId: UserId;
  readonly assetId: SandboxWireId<AssetId>;
  readonly pluginId: PluginId | null;
  /** The child depth the import's writes carry on their events. */
  readonly automationDepth: number;
}
export type ImportOwnedAsset<T> = (request: OwnedAssetImportRequest) => Promise<T>;
