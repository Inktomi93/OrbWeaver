import { INSTALLED_PLUGINS_SUBCATEGORY_ID } from "@orb/contracts/settings-catalog";
import type { PluginId } from "@orb/kit/ids";
import { openConfigTo, openConfigToPlugin } from "./config-nav-store.ts";

export const BUDDY_PROPOSALS_SUBCATEGORY_ID = "buddy-proposals";

/** The config host scrolls and focuses this plugin's own installed card. */
export function installedPluginControlId(pluginId: PluginId): string {
  return `config-installed-plugin-${pluginId}`;
}

/** Open the plugin named by the notification, not whichever installed row sorts first. */
export function openInstalledPlugin(pluginId: PluginId): void {
  openConfigToPlugin(INSTALLED_PLUGINS_SUBCATEGORY_ID, pluginId);
}

/** Open the buddy's approval screen: where a buddy notification's result shows up (D364). */
export function openBuddyProposals(): void {
  openConfigTo("plugins", BUDDY_PROPOSALS_SUBCATEGORY_ID);
}
