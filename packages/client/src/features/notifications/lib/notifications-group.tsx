// The Notifications config group — a `sections` SKIMMER on the user shelf, owned by features/notifications, the feature
// whose inbox and notices the choices govern. Its one row is the contribution beside this file
// (`notification-delivery-section.tsx`).

import { Bell } from "@orb/ui/icons";
import type { ConfigGroupDefinition } from "#state";
import { NOTIFICATIONS_GROUP_LABEL } from "./notifications-copy.ts";

export const notificationsGroup: ConfigGroupDefinition = {
  id: "notifications",
  shelf: "user",
  label: NOTIFICATIONS_GROUP_LABEL,
  icon: Bell,
  description: "Pick how each notification reaches you: a pop-up, your inbox, or off.",
  body: { kind: "sections" },
};
