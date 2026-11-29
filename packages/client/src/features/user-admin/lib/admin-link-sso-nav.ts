// B5 — the "Link SSO identity" section's nav entry (the db-surgery-free mode-switch migration surface). The
// ONE `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp;
// split out so neither imports the other (the admin-approvals-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_LINK_SSO_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "link-sso");
