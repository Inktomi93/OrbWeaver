// The Providers settings-SECTION CONTRIBUTION at the `admin` anchor. No `owns` claim: the rows live behind the
// `connection.*AdminProvider*` verbs, not the settings tiers. No `when`: the admin pane carries the viewer gate.

import type { ConfigSectionContribution } from "#state";
import { AdminProvidersSection } from "../components/admin-providers-section.tsx";
import { ADMIN_PROVIDERS_SUBCATEGORY } from "./admin-providers-nav.ts";

export const adminProvidersSection: ConfigSectionContribution = {
  id: "admin-providers",
  anchor: "admin",
  nav: ADMIN_PROVIDERS_SUBCATEGORY,
  body: (anchorId) => <AdminProvidersSection anchorId={anchorId} />,
};
