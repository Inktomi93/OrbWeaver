// The Providers section's nav entry: the ONE `ConfigSubcategory` shared by the contribution and the section body's
// `<Section>` anchor, split out so neither imports the other.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_PROVIDERS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "providers");
