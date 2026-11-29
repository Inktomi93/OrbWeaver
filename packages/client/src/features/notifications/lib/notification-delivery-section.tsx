// The notification-delivery config-SECTION CONTRIBUTION — the co-located def features/notifications exports on its front
// door; the composition root (compose/config-sections.ts) assembles it into the config-section registry at the
// `notifications` anchor. It claims the `notifications` namespace's ONE key, so the settings key partition covers it;
// each kind's row binds one entry of that key (`delivery.<kind>`) for its modified mark and Reset.

import type { ConfigSectionContribution } from "#state";
import { NotificationDeliverySection } from "../components/notification-delivery-section.tsx";
import { NOTIFICATION_DELIVERY_SECTION_ID, NOTIFICATION_DELIVERY_SUBCATEGORY } from "./notification-delivery-model.ts";

export const notificationDeliverySection: ConfigSectionContribution = {
  id: NOTIFICATION_DELIVERY_SECTION_ID,
  anchor: "notifications",
  nav: NOTIFICATION_DELIVERY_SUBCATEGORY,
  owns: { tier: "user", section: "notifications", keys: ["delivery"] },
  body: (anchorId) => <NotificationDeliverySection anchorId={anchorId} sectionId={NOTIFICATION_DELIVERY_SECTION_ID} />,
};
