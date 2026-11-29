// plugins-nav — the Plugins group's nav entries, the ONE home for both ends of the anchor wiring (the
// `workloads-jobs-nav.ts` precedent): each contribution def spells its `nav` from these, and each section body
// stamps `configAnchorId("plugins", …)` from the same constant, so scroll-spy and search jump can never point
// at an anchor nobody rendered. The group itself is a `sections` skimmer —
// these two plus the admin-gated distribute section ARE its rows.

import { CONFIG_CATALOG, INSTALLED_PLUGINS_SUBCATEGORY_ID } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { BUDDY_PROPOSALS_SUBCATEGORY_ID, configSubcategory } from "#state";
import { BUDDY_PROPOSALS_HEADING } from "./buddy-approval-copy.ts";

export const PLUGINS_INSTALLED_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.plugins, INSTALLED_PLUGINS_SUBCATEGORY_ID);

export const PLUGINS_BUDDY_SUBCATEGORY: ConfigSubcategory = {
  id: BUDDY_PROPOSALS_SUBCATEGORY_ID,
  label: BUDDY_PROPOSALS_HEADING,
  keywords: ["buddy", "companion", "proposal", "approve", "review", "build", "install", "update"],
  teach: {
    summary: "Plugins your buddy built for you. Each waits here until you review what it can do and what changed, then approve it.",
    affects: ["which of your buddy's plugins are installed on this account"],
  },
};

export const PLUGINS_INSTALL_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.plugins, "install");
