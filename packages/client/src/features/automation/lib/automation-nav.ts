// The Automation group's nav entries — the ONE home for both ends of the
// anchor wiring: each contribution def spells its `nav` from these and each section body stamps
// `configAnchorId("automation", …)` from the same constant, so a LIST row can never address an anchor no
// section stamps (the `OWNER_*_ANCHOR` constants the surface used to export, re-homed as navs).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const AUTOMATION_RULES_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.automation, "rules");

export const AUTOMATION_BUDGET_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.automation, "budget");
