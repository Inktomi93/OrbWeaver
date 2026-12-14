// Shared defaults are readable too; absence is false, infrastructure faults still propagate.
import type { PresetReadable } from "@orb/contracts/preset";
import type { LoadOptionalPreset } from "#src/ports/preset.ts";

export function createPresetReadable(loadOptional: LoadOptionalPreset): PresetReadable {
  return async (presetId, userId): Promise<boolean> => (await loadOptional(userId, presetId)) !== null;
}
