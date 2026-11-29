// The Rate-limits admin-section nav entry (Phase B ③) — the ONE `ConfigSubcategory` shared by the
// contribution def (rate-limits-section def) and the section's `<Section>` anchor stamp; split out so
// neither imports the other (the memory-settings-section-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const RATE_LIMITS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "rate-limits");
