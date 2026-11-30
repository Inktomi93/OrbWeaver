// verb: deliveryFor — how one kind reaches one recipient: the user's stored choice, else the kind's default
// (`NOTIFICATION_DELIVERY_DEFAULTS`). The choice is read live on every call, so a change applies to the next
// arrival and the next read with no restart and no cache to invalidate.
//
// `record` never asks: the row is always written, so a producer's co-statements, a standing ask's supersede and a
// later un-mute all stay correct. The choice only decides what the recipient is SHOWN — `list` and `replaySince`
// drop a muted kind (`substrate/muted.ts`; `list` keeps a muted invite or nomination that is still open), and the live room raises no
// frame for it.

import type { NotificationDelivery } from "@orb/contracts/notifications";
import { resolveNotificationDelivery } from "@orb/contracts/notifications";
import type { DeliveryForParams } from "../contract/params.ts";
import type { NotificationsContext, NotificationsService } from "../contract/service.ts";

export function createDelivery(ctx: NotificationsContext): Pick<NotificationsService, "deliveryFor"> {
  async function deliveryFor(params: DeliveryForParams): Promise<NotificationDelivery> {
    return resolveNotificationDelivery(await ctx.resolveDeliveryPrefs(params.recipientUserId), params.type);
  }
  return { deliveryFor };
}
