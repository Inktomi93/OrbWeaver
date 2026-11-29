// The Notifications config group — a `sections` SKIMMER on the user shelf, owned by features/notifications, the feature
// whose inbox and notices the choices govern. Its one row is the contribution beside this file
// (`notification-delivery-section.tsx`).

import { Bell } from "@orb/ui/icons";
import type { ConfigGroupDefinition } from "#state";

export const notificationsGroup: ConfigGroupDefinition = {
  id: "notifications",
  shelf: "user",
  label: "Notifications",
  icon: Bell,
  description: "Choose which notifications pop up, which wait in your inbox, and which stay off.",
  body: { kind: "sections" },
};
