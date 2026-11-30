import type { CatalogGroup } from "./types.ts";

/** The Installed section: a plugin notice opens it at that plugin's own card. */
export const INSTALLED_PLUGINS_SUBCATEGORY_ID = "installed";
/** The buddy's proposals (D364): each plugin change it built waits here for the user's approval. Only a viewer who
 *  hatched a buddy sees the section. */
export const BUDDY_PROPOSALS_SUBCATEGORY_ID = "buddy-proposals";

export const PLUGINS_CATALOG = {
  [INSTALLED_PLUGINS_SUBCATEGORY_ID]: {
    label: "Installed",
    keywords: ["plugin", "extension", "script", "sandbox", "enable", "disable", "remove", "uninstall", "update", "upgrade", "log"],
    teach: {
      summary: "Your installed plugins: enable, disable, remove or update each one, and manage the capabilities you grant it.",
      affects: ["which plugins run and what they may do, on this account"],
    },
    settings: {
      ["plugin-permissions"]: {
        label: "What a plugin is allowed to do",
        keywords: ["permission", "capability", "grant", "consent", "reach", "hosts", "network", "allow"],
        teach: {
          summary: "Every capability a plugin asked for, granted or denied per plugin. Nothing runs with a reach you did not consent to.",
          affects: ["what that plugin may see and do, for your account only"],
        },
      },
    },
  },
  [BUDDY_PROPOSALS_SUBCATEGORY_ID]: {
    label: "From your familiar",
    keywords: ["buddy", "companion", "proposal", "approve", "review", "build", "install", "update"],
    teach: {
      summary:
        "Plugins your familiar built for you. Each waits in its Den until you review what it can do and what changed, then approve it; this lists them and opens the Den on each.",
      affects: ["which of your familiar's plugins are installed on this account"],
    },
  },
  ["install"]: {
    label: "Add a plugin",
    keywords: ["install", "bundle", "zip", "manifest", "add", "sideload", "grant", "permission"],
    teach: {
      summary: "Sideload a plugin bundle (zip or manifest) and review its permission requests before granting access.",
      affects: ["which plugins are available to install on this account"],
    },
  },
  ["distribute"]: {
    label: "Distribute to everyone",
    navLabel: "Distribute",
    keywords: ["distribute", "everyone", "all users", "server-wide", "deploy", "publish", "admin", "roll out", "withdraw"],
    teach: { summary: "Publish a plugin to every account on this deployment, or withdraw it. Admin only.", affects: ["every account on this deployment"] },
    settings: {
      ["published-plugins"]: {
        label: "Plugins published to every account",
        keywords: ["published", "distributed", "server-wide", "withdraw", "remove for everyone"],
        teach: {
          summary: "Plugins published to every account on this deployment; withdrawing removes them for everyone.",
          affects: ["every account on this deployment"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
