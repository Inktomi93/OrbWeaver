import type { BindingActor } from "@orb/contracts/inference";
import type { RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import type { ReadOwnedAssetBytes, ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";

export interface PluginQuietLlmDeps {
  readonly roleClientsFor: (funder: AdmittedFunder, actor?: BindingActor) => Promise<RoleClientsWithSignal>;
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  readonly assets: { readonly readOwnedAssetBytes: ReadOwnedAssetBytes };
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
}
