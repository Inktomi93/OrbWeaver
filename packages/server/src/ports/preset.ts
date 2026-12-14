import type { PresetDetail, RolePresetParams } from "@orb/contracts/preset";
import type { PresetId, UserId } from "@orb/kit/ids";

/** A user's buddy-role preset params, `undefined` under the loop's own defaults. The preset domain owns the verb; the
 *  buddy loop takes it as an injected op and folds it exactly as a chat turn folds a preset. */
export type ResolveBuddyPresetParams = (userId: UserId) => Promise<RolePresetParams | undefined>;

/** A missing or foreign preset is optional; operational failures are not. */
export type LoadOptionalPreset = (userId: UserId, id: PresetId) => Promise<PresetDetail | null>;
