import type { MarkAllReadResult, NotificationDelivery, NotificationDeliveryPrefs, NotificationType, PresenceSnapshot } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";

/** How one kind reaches a user holding `prefs`. */
export function resolveNotificationDelivery(prefs: NotificationDeliveryPrefs, type: NotificationType): NotificationDelivery {
  return prefs[type] ?? NOTIFICATION_DELIVERY_DEFAULTS[type];
}

/** The kinds `prefs` mutes. */
export function mutedNotificationTypes(prefs: NotificationDeliveryPrefs): readonly NotificationType[] {
  return NOTIFICATION_TYPES.filter((type) => resolveNotificationDelivery(prefs, type) === "mute");
}

export const presenceSnapshotSchema = z.strictObject({
  onlineUserIds: z.array(brandedId("UserId")).readonly(),
  lastSeen: z.array(z.strictObject({ userId: brandedId("UserId"), lastSeenAt: z.number() })).readonly(),
}) satisfies z.ZodType<PresenceSnapshot>;

export const markAllReadResultSchema = z.strictObject({ markedCount: z.number() }) satisfies z.ZodType<MarkAllReadResult>;
