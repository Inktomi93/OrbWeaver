// The Providers section's nav entry: the ONE `ConfigSubcategory` shared by the contribution and the section body's
// `<Section>` anchor, split out so neither imports the other.

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_PROVIDERS_SUBCATEGORY: ConfigSubcategory = configSubcategory("admin", "providers");
