// Character owns greeting selection and completion; settings and preset supply only their canonical values.

import type { ReadDefaultPresetId } from "@orb/contracts/settings";
import type { RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import type { ReadOptionalPresetConfig } from "#src/ports/character.needs.ts";
import type { ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";

export interface GreetingTemplateDeps {
  readonly readDefaultPresetId: ReadDefaultPresetId;
  readonly readPresetConfig: ReadOptionalPresetConfig;
}
export interface GreetingCompletionDeps {
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<Pick<RoleClientsWithSignal, "summarize">>;
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
}
