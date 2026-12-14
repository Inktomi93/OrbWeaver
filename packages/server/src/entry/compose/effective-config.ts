import type { SettingsService } from "#domain/settings";
import type { EffectiveConfigWiring } from "../contract/services.ts";

/** Surface settings' effective-config seam for boot warm + downstream injection. */
export function createEffectiveConfigWiring(settings: Pick<SettingsService, "getEffectiveConfig" | "reloadEffectiveConfig">): EffectiveConfigWiring {
  return {
    getEffectiveConfig: settings.getEffectiveConfig,
    reload: settings.reloadEffectiveConfig,
  };
}
