// The "Distribute to everyone" section's nav entry (D147 clause (d) — the admin fan-out). The ONE
// `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp; split
// out so neither imports the other (the admin-link-sso-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const PLUGIN_DISTRIBUTE_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.plugins, "distribute");
