// The System-tuning admin-section nav entry (Phase B ⑩) — the ONE `ConfigSubcategory` shared by the
// contribution def and the section's `<Section>` anchor stamp; split out so neither imports the other (the
// rate-limits-section-nav precedent).

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const SYSTEM_TUNING_SUBCATEGORY: ConfigSubcategory = configSubcategory("admin", "system-tuning");
