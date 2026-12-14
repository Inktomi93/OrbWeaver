import type { PluginAssetReadOps, ReadPluginBundleBytes, ReadPublishedPluginBundle } from "@orb/contracts/plugin";
import type { Logger } from "#foundation/observability";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { AssetsService } from "./service.ts";

export interface PluginAssetReadDeps {
  readonly assets: Pick<AssetsService, "readOwnedAssetBytes" | "loadAssetBytes" | "assetCasRefById">;
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
  readonly logger: Logger;
}
export interface PluginAssetReads {
  readonly read: PluginAssetReadOps["read"];
  readonly readBytes: ReadPluginBundleBytes;
  readonly readPublishedBundle: ReadPublishedPluginBundle;
}
