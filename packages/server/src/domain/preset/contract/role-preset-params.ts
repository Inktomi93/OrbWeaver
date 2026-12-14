// Which preset each role reads (D304, 4483), for the user who funds it. The resolvers are injected ops: a background task
// takes the Utility role's params, the buddy loop takes its build turns' params, folded exactly as a chat turn folds a
// preset, and a read that previews a chat turn with no room behind it takes the Chat role's.

import type { LoadUserSettings } from "@orb/contracts/settings";
import type { ResolveChatRolePresetParams, ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";
import type { ResolveBuddyPresetParams } from "#src/ports/preset.ts";
import type { PresetService } from "./service.ts";

export interface RolePresetParamsDeps {
  readonly preset: Pick<PresetService, "get">;
  readonly loadUserSettings: LoadUserSettings;
}
export interface RolePresetParamsResolvers {
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  readonly resolveBuddyPresetParams: ResolveBuddyPresetParams;
  readonly resolveChatRolePresetParams: ResolveChatRolePresetParams;
}
