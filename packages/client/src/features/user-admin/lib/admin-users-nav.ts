// The Users section's nav entry (SET-SEAMS stage 3) — the ONE `ConfigSubcategory` shared by the
// contribution def and the section body's `<Section>` anchor stamp; split out so neither imports the other
// (the system-tuning-nav precedent). The `(anchor, subId)` pair is byte-identical to the pre-split pane's
// own subcategory (§7.1), so every deep link and search leaf still lands.

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_USERS_SUBCATEGORY: ConfigSubcategory = configSubcategory("admin", "users");
