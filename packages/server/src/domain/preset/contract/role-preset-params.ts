// Which preset each non-chat role reads (D304, 4483), for the user who funds it. The resolvers are injected ops: a
// background task takes the Utility role's params, and the buddy loop takes its build turns' params, folded exactly as a
// chat turn folds a preset.

import type { ResolveBuddyPresetParams, ResolveUtilityPresetParams } from "@orb/contracts/preset";
import type { LoadUserSettings } from "@orb/contracts/settings";
import type { PresetService } from "./service.ts";

export interface RolePresetParamsDeps {
  readonly preset: Pick<PresetService, "get">;
  readonly loadUserSettings: LoadUserSettings;
}
export interface RolePresetParamsResolvers {
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  readonly resolveBuddyPresetParams: ResolveBuddyPresetParams;
}
