// A2 — the Approvals section's nav entry (the account-approval queue for OIDC_REQUIRE_APPROVAL). The ONE
// `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp; split
// out so neither imports the other (the admin-users-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ADMIN_APPROVALS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "approvals");
