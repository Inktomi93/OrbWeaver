// The Global settings section's nav entry (the read-only list of the server-wide settings rows). The ONE
// `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp; split
// out so neither imports the other (the admin-approvals-nav precedent).

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_GLOBAL_SETTINGS_SUBCATEGORY: ConfigSubcategory = configSubcategory("admin", "global-settings");
