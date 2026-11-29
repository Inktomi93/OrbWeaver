// The notifications room's one mount, at the app root beside the other always-on rooms. The inbox's freshness and its
// toasts must not depend on which lens of the bell is on screen: on a phone the bell exists only inside the You sheet,
// so a room attached by the bell would leave a closed sheet deaf to every arrival.

import { useInvalidation } from "#data";
import { useInboxStream } from "../hooks/use-inbox-stream.ts";

export function NotificationsRoom(): null {
  useInboxStream({ invalidation: useInvalidation() });
  return null;
}
