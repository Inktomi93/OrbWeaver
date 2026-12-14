import type { NotificationDeliveryGroupId, NotificationSectionId } from "@orb/contracts/settings-catalog";

export function notificationSectionId(id: NotificationDeliveryGroupId): NotificationSectionId {
  return `notification-delivery-${id}`;
}
