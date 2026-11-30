// The Plugins group's buddy section CONTRIBUTION (D364): the approval screen of each plugin change the user's buddy
// built. Gated on a hatched buddy, so a viewer who never hatched sees nothing of it (D362). No `owns`: buddy verbs,
// not settings.

import type { ConfigSectionContribution, SettingsViewerView } from "#state";
import { BuddyProposalsSection } from "../components/buddy-proposals-section.tsx";
import { PLUGINS_BUDDY_SUBCATEGORY } from "./plugins-nav.ts";

export const pluginsBuddySection: ConfigSectionContribution = {
  id: "plugins-buddy",
  anchor: "plugins",
  nav: PLUGINS_BUDDY_SUBCATEGORY,
  when: (viewer: SettingsViewerView): boolean => viewer.buddyHatched,
  body: (anchorId) => <BuddyProposalsSection anchorId={anchorId} />,
};
