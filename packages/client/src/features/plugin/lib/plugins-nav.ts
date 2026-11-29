// plugins-nav — the Plugins group's nav entries, the ONE home for both ends of the anchor wiring (the
// `workloads-jobs-nav.ts` precedent): each contribution def spells its `nav` from these, and each section body
// stamps `configAnchorId("plugins", …)` from the same constant, so scroll-spy and search jump can never point
// at an anchor nobody rendered. The group itself is a `sections` skimmer —
// these two plus the admin-gated distribute section ARE its rows.

import type { ConfigSubcategory } from "#state";
import { BUDDY_PROPOSALS_SUBCATEGORY_ID, INSTALLED_PLUGINS_SUBCATEGORY_ID } from "#state";
import { BUDDY_PROPOSALS_HEADING } from "./buddy-approval-copy.ts";

const PLUGIN_PERMISSIONS_SETTING_ID = "plugin-permissions";

export const PLUGINS_INSTALLED_SUBCATEGORY: ConfigSubcategory = {
  id: INSTALLED_PLUGINS_SUBCATEGORY_ID,
  label: "Installed",
  keywords: ["plugin", "extension", "script", "sandbox", "enable", "disable", "remove", "uninstall", "update", "upgrade", "log"],
  teach: {
    summary: "Your installed plugins: enable, disable, remove or update each one, and manage the capabilities you grant it.",
    affects: ["which plugins run and what they may do, on this account"],
  },
  settings: [
    {
      id: PLUGIN_PERMISSIONS_SETTING_ID,
      label: "What a plugin is allowed to do",
      keywords: ["permission", "capability", "grant", "consent", "reach", "hosts", "network", "allow"],
      teach: {
        summary: "Every capability a plugin asked for, granted or denied per plugin. Nothing runs with a reach you did not consent to.",
        affects: ["what that plugin may see and do, for your account only"],
      },
    },
  ],
};

export const PLUGINS_BUDDY_SUBCATEGORY: ConfigSubcategory = {
  id: BUDDY_PROPOSALS_SUBCATEGORY_ID,
  label: BUDDY_PROPOSALS_HEADING,
  keywords: ["buddy", "companion", "proposal", "approve", "review", "build", "install", "update"],
  teach: {
    summary: "Plugins your buddy built for you. Each waits here until you review what it can do and what changed, then approve it.",
    affects: ["which of your buddy's plugins are installed on this account"],
  },
};

export const PLUGINS_INSTALL_SUBCATEGORY: ConfigSubcategory = {
  id: "install",
  label: "Add a plugin",
  keywords: ["install", "bundle", "zip", "manifest", "add", "sideload", "grant", "permission"],
  teach: {
    summary: "Sideload a plugin bundle (zip or manifest) and review its permission requests before granting access.",
    affects: ["which plugins are available to install on this account"],
  },
};
