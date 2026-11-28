// The notification-delivery config-SECTION CONTRIBUTION — the co-located def features/notifications exports on its front
// door; the composition root (compose/config-sections.ts) assembles it into the config-section registry at the
// `chat-behavior` anchor, where the invitations, handoffs and room notices it governs originate. It claims the
// `notifications` namespace's ONE key, so the settings key partition covers it.

import type { ConfigSectionContribution } from "#state";
import { NotificationDeliverySection } from "../components/notification-delivery-section.tsx";
import { NOTIFICATION_DELIVERY_SECTION_ID, NOTIFICATION_DELIVERY_SUBCATEGORY } from "./notification-delivery-model.ts";

export const notificationDeliverySection: ConfigSectionContribution = {
  id: NOTIFICATION_DELIVERY_SECTION_ID,
  anchor: "chat-behavior",
  nav: NOTIFICATION_DELIVERY_SUBCATEGORY,
  owns: { tier: "user", section: "notifications", keys: ["delivery"] },
  body: (anchorId) => <NotificationDeliverySection anchorId={anchorId} />,
};
