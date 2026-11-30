// The one read of a recipient's muted kinds, shared by every verb that withholds them (`list`, `replaySince`,
// `markAllRead`) so the wires and the read flip can never disagree about what the inbox holds.
//
// A muted invite or host nomination is withheld only while it cannot be acted on. The inbox row's Accept is the only
// in-app door to a pending handle invite or host handoff, so muting the kind silences its alert (no frame, no toast, no
// resume) and never removes the row while it is still open. `list` and `markAllRead` carry that exception; `replaySince` does not, because the live
// room raises no frame for a muted kind and the resume cursor must agree with it.

import type { NotificationType } from "@orb/contracts/notifications";
import { mutedNotificationTypes } from "@orb/contracts/notifications";
import type { UserId } from "@orb/kit/ids";
import type { NotificationsContext } from "../contract/service.ts";

const LISTED_WHILE_OPEN = ["invite", "handoff-nominated"] as const satisfies readonly NotificationType[];

export async function mutedTypesOf(ctx: NotificationsContext, recipientUserId: UserId): Promise<readonly NotificationType[]> {
  return mutedNotificationTypes(await ctx.resolveDeliveryPrefs(recipientUserId));
}

export interface MutedKinds {
  /** Kinds dropped in the query: their rows are never shown. */
  readonly hidden: readonly NotificationType[];
  /** Muted kinds whose rows are shown only while their decision is still open. */
  readonly whileOpen: readonly NotificationType[];
}

export function splitMutedKinds(muted: readonly NotificationType[]): MutedKinds {
  const isOpenListed = (type: NotificationType): boolean => LISTED_WHILE_OPEN.some((kind) => kind === type);
  return { hidden: muted.filter((type) => !isOpenListed(type)), whileOpen: muted.filter(isOpenListed) };
}
