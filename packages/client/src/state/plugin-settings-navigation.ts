import { INSTALLED_PLUGINS_SUBCATEGORY_ID } from "@orb/contracts/settings-catalog";
import type { PluginId } from "@orb/kit/ids";
import { openConfigToPlugin } from "./config-nav-store.ts";

/** The config host scrolls and focuses this plugin's own installed card. */
export function installedPluginControlId(pluginId: PluginId): string {
  return `config-installed-plugin-${pluginId}`;
}

/** Open the plugin named by the notification, not whichever installed row sorts first. */
export function openInstalledPlugin(pluginId: PluginId): void {
  openConfigToPlugin(INSTALLED_PLUGINS_SUBCATEGORY_ID, pluginId);
}
