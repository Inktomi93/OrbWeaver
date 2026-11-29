// The Workloads-tuning settings-section nav entry (Phase B ⑤) — the ONE `ConfigSubcategory` shared by the
// contribution def (workloads-tuning-section.tsx) and the section surface's `<Section>` anchor stamp; split
// out so neither imports the other (the memory-settings-section-nav precedent).

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const WORKLOADS_TUNING_SUBCATEGORY: ConfigSubcategory = configSubcategory("workloads", "tuning");
