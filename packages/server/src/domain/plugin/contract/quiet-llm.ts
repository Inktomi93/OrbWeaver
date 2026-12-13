import type { ReadOwnedAssetBytes } from "@orb/contracts/assets";
import type { ResolveHostPrincipalOp } from "@orb/contracts/identity";
import type { BindingActor } from "@orb/contracts/inference";
import type { ResolveUtilityPresetParams } from "@orb/contracts/preset";
import type { RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";

export interface PluginQuietLlmDeps {
  readonly roleClientsFor: (funder: AdmittedFunder, actor?: BindingActor) => Promise<RoleClientsWithSignal>;
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  readonly assets: { readonly readOwnedAssetBytes: ReadOwnedAssetBytes };
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
}
