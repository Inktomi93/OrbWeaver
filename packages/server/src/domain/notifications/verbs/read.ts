// verbs: markAllRead · dismiss — the caller's inbox-state flips. Both are recipient-scoped to
// principal.userId (WHERE-clause scope): a notification that isn't the caller's matches nothing ->
// DomainNotFoundError, so a user can't probe another's inbox. Both are idempotent — the timestamp is set
// once (COALESCE in persistence).

import type { InboxView, MarkAllReadResult } from "@orb/contracts/notifications";
import { DomainNotFoundError } from "@orb/kit/errors";
import type { DismissParams, MarkAllReadParams } from "../contract/params.ts";
import type { NotificationsContext, NotificationsService } from "../contract/service.ts";
import { dismissScoped, markAllReadScoped, selectActiveOfTypes } from "../persistence/queries.ts";
import { asksNothing, asSettled, NO_STANDING_ASKS, standingAsksOf, withActionable } from "../substrate/actionable.ts";
import { mutedTypesOf, splitMutedKinds } from "../substrate/muted.ts";

const ENTITY = "notification";

export function createRead(ctx: NotificationsContext): Pick<NotificationsService, "markAllRead" | "dismiss"> {
  async function markAllRead(params: MarkAllReadParams): Promise<MarkAllReadResult> {
    const withheld = await mutedTypesOf(ctx, params.principal.userId);
    // A muted invite or nomination still open is listed, so opening the inbox reads it like any other row the reader saw.
    const open = await selectActiveOfTypes(ctx.db, params.principal.userId, splitMutedKinds(withheld).whileOpen);
    const asks = standingAsksOf(open, params.principal.userId);
    const standing = asksNothing(asks) ? NO_STANDING_ASKS : await ctx.resolveStandingAsks(asks);
    const shown = withActionable(open, standing)
      .filter((row) => row.actionable)
      .map((row) => row.id);
    const markedCount = await markAllReadScoped(ctx.db, params.principal.userId, ctx.now(), { withheld, shown });
    return { markedCount };
  }

  async function dismiss(params: DismissParams): Promise<InboxView> {
    const row = await dismissScoped(ctx.db, params.principal.userId, params.notificationId, ctx.now());
    if (row === undefined) {
      throw new DomainNotFoundError({ kind: ENTITY, id: params.notificationId });
    }
    // Dismissed = settled: the row has left the inbox, so it asks nothing of anyone.
    return asSettled(row);
  }

  return { markAllRead, dismiss };
}
