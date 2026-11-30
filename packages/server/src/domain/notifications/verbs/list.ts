// verb: list — one state of the CALLER's OWN inbox. Recipient-scoped to
// `principal.userId` (the scope is in the persistence WHERE clause — there is no cross-user read),
// newest-first, cursor-paged on the monotonic `seq`. `nextCursor` is the last row's `seq` when a
// row follows it, else `null` (inbox exhausted).

import type { ListInboxResult } from "@orb/contracts/notifications";
import { getLog } from "#foundation/observability";
import type { ListInboxParams } from "../contract/params.ts";
import type { NotificationsContext, NotificationsService } from "../contract/service.ts";
import { selectInbox } from "../persistence/queries.ts";
import { asksNothing, asSettled, NO_STANDING_ASKS, standingAsksOf, withActionable } from "../substrate/actionable.ts";
import { mutedTypesOf, splitMutedKinds } from "../substrate/muted.ts";

// One page of the inbox; the client pages by `nextCursor`.
const PAGE_SIZE = 50;

export function createList(ctx: NotificationsContext): Pick<NotificationsService, "list"> {
  async function list(params: ListInboxParams): Promise<ListInboxResult> {
    const state = params.state ?? "active";
    // A muted kind is withheld from both states: its rows exist (record always writes) but the reader chose not to see them.
    // The active state keeps a muted invite that is still open, so the inbox row's Accept stays reachable.
    const muted = await mutedTypesOf(ctx, params.principal.userId);
    const { hidden, whileOpen } = splitMutedKinds(muted);
    const withheld = state === "active" ? hidden : muted;
    const { rows, nextCursor, unreadable } = await selectInbox(ctx.db, params.principal.userId, { state, cursor: params.cursor, limit: PAGE_SIZE, withheld });
    if (unreadable.length > 0) {
      // Ids only: the stored payload is the thing that failed to decode, and it is the user's own text.
      getLog(ctx.logger).warn({ notificationIds: unreadable }, "notifications: skipped unreadable dismissed rows");
    }
    if (state === "dismissed") {
      return { items: rows.map(asSettled), nextCursor };
    }
    // `actionable` — ONE cross-feature call per PAGE, skipped entirely when this page names no
    // chat-owned decision, and stamped through the same substrate `replaySince` uses so the two wires
    // carrying `InboxView` can never disagree about the bell's dot.
    const asks = standingAsksOf(rows, params.principal.userId);
    const standing = asksNothing(asks) ? NO_STANDING_ASKS : await ctx.resolveStandingAsks(asks);
    // A settled muted invite is dropped after the read, so a page can come back short of PAGE_SIZE and still carry a cursor.
    const items = withActionable(rows, standing).filter((item) => item.actionable || !whileOpen.includes(item.type));
    return { items, nextCursor };
  }
  return { list };
}
