// The notification-delivery config-SECTION CONTRIBUTIONS — the co-located defs features/notifications exports on its front
// door; the composition root (compose/config-sections.ts) assembles them into the config-section registry at the
// `notifications` anchor. One section per kind group, each claiming the entries of its own kinds in the `notifications`
// namespace's `delivery` map, so the settings key partition covers the map by entry. The Shared chats section is gated on
// the deployment seating a second human, through the one `when` list, search and render all run.

import type { ConfigSectionContribution, SettingsViewerView } from "#state";
import { NotificationDeliverySection } from "../components/notification-delivery-section.tsx";
import { DELIVERY_GROUPS } from "./notification-delivery-model.ts";

export const notificationDeliverySections: readonly ConfigSectionContribution[] = DELIVERY_GROUPS.map((group) => ({
  id: group.sectionId,
  anchor: "notifications",
  nav: group.subcategory,
  ...(group.multiHuman ? { when: (viewer: SettingsViewerView): boolean => viewer.multiHumanCapable } : {}),
  owns: { tier: "user", section: "notifications", keys: group.claimKeys },
  body: (anchorId) => <NotificationDeliverySection anchorId={anchorId} group={group} />,
}));
