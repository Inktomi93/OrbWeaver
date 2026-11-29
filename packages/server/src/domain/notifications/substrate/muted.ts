// The one read of a recipient's muted kinds, shared by every verb that withholds them (`list`, `replaySince`,
// `markAllRead`) so the wires and the read flip can never disagree about what the inbox holds.

import type { NotificationType } from "@orb/contracts/notifications";
import { mutedNotificationTypes } from "@orb/contracts/notifications";
import type { UserId } from "@orb/kit/ids";
import type { NotificationsContext } from "../contract/service.ts";

export async function mutedTypesOf(ctx: NotificationsContext, recipientUserId: UserId): Promise<readonly NotificationType[]> {
  return mutedNotificationTypes(await ctx.resolveDeliveryPrefs(recipientUserId));
}
