// The Schedules section's nav entry (SET-SEAMS stage 3) — the ONE `ConfigSubcategory` shared by the
// contribution def and the section body's `<Section>` anchor stamp; split out so neither imports the other.
// The `(anchor, subId)` pair is byte-identical to the pre-split pane's own subcategory (§7.1).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const WORKLOADS_SCHEDULES_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.workloads, "schedules");
