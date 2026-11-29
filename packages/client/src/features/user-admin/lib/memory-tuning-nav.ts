// The Memory-tuning admin-section nav entry (Phase B ③) — the ONE `ConfigSubcategory` shared by the
// contribution def and the section's `<Section>` anchor stamp; split out so neither imports the other.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const MEMORY_TUNING_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "memory-tuning");
