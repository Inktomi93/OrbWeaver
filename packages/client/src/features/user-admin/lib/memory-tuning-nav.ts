// The Memory-tuning admin-section nav entry (Phase B ③) — the ONE `ConfigSubcategory` shared by the
// contribution def and the section's `<Section>` anchor stamp; split out so neither imports the other.

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const MEMORY_TUNING_SUBCATEGORY: ConfigSubcategory = configSubcategory("admin", "memory-tuning");
