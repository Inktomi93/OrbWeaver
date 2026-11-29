// The durable per-user inbox reads/writes — the bell's data layer over the `notifications` router. All
// shapes are tRPC-inferred so a wire reshape breaks here at compile time. The inbox is NOT covered by
// the chat bus or the user bus — its driver is the router's own durable-first subscription
// (use-inbox-stream.ts), so the write verbs below carry an explicit `invalidates`. Older rows load on request,
// so the bell's counts cover the pages loaded so far.

import type { InboxState } from "@orb/contracts/notifications";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { CollectionSurface, Trpc } from "#data";
import { createCollectionSurface, createEntityMutation, useTRPC } from "#data";

/** One `notifications.list` page. */
type InboxPage = inferOutput<Trpc["notifications"]["list"]>;

/** The keyset-paged inbox. An omitted `state` is the active inbox. */
export const useInboxCollection = createCollectionSurface({
  query: (trpc: Trpc, params: { readonly state?: InboxState }) =>
    trpc.notifications.list.infiniteQueryOptions(params, { getNextPageParam: (page: InboxPage) => page.nextCursor }),
  itemsOf: (page: InboxPage) => page.items,
  idOf: (item: InboxPage["items"][number]) => item.id,
});

export interface InboxRead {
  /** The active inbox rows (newest-first), `[]` until the read lands (the bell never suspends chrome). */
  readonly items: readonly InboxPage["items"][number][];
  /** `readAt === null` rows — the NEW half of the bell's indicator, and the half opening the inbox clears. */
  readonly unreadCount: number;
  /** Rows still waiting on a DECISION — the pending half of the indicator (#1799). Read straight off the
   *  server's `InboxView.actionable` and never re-derived here: whether an invite is still open lives in the
   *  chat domain's own state (a share-link accept or a host revoke settles it with no inbox row changing),
   *  and a client that guessed from the row's TYPE would keep the dot lit on decisions that no longer exist.
   *  Reading the inbox does not move this number; only acting on a row does. */
  readonly pendingCount: number;
  /** The UNION of the two above — how many rows are waiting for this reader at all (#1815). A row that is
   *  both new and undecided counts ONCE, which is why it is derived here rather than added at a call site:
   *  `unreadCount + pendingCount` would double the commonest row in the inbox (a freshly-arrived invite).
   *
   *  It exists because the phone's tell is a SINGLE number for a SINGLE mark. The bell needs the halves
   *  apart (`unreadCount` is also the mark-read trigger); the You tab's badge needs the whole, and both
   *  must be one derivation over one read or the two surfaces disagree about whether anything is waiting. */
  readonly waitingCount: number;
  /** The read's paging: more rows may sit below the loaded pages. */
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  /** The first read is still in flight, so an empty `items` says nothing yet. */
  readonly loading: boolean;
  /** There are no rows to show because the read failed, which is not an empty inbox. */
  readonly readFailed: boolean;
  /** The reader's last Load more press failed. */
  readonly loadMoreFailed: boolean;
  readonly loadMore: CollectionSurface<unknown>["loadMore"];
  readonly retry: () => void;
}

/** The bell's inbox read — non-suspense (topbar chrome degrades to an empty inbox, never a fallback). */
export function useInbox(): InboxRead {
  const trpc = useTRPC();
  const inbox = useInboxCollection({ trpc }, {});
  const { items } = inbox;
  return {
    items,
    unreadCount: items.filter((item) => item.readAt === null).length,
    pendingCount: items.filter((item) => item.actionable).length,
    waitingCount: items.filter((item) => item.readAt === null || item.actionable).length,
    hasNextPage: inbox.hasNextPage,
    isFetchingNextPage: inbox.isFetchingNextPage,
    loading: inbox.isPending,
    readFailed: inbox.error !== null && items.length === 0,
    loadMoreFailed: inbox.loadMoreFailed,
    loadMore: inbox.loadMore,
    retry: inbox.refetch,
  };
}

/** Bulk "opening the bell reads everything" — ONE mutation + ONE reconcile, not a per-row loop. */
export const useMarkAllNotificationsRead = createEntityMutation<inferInput<Trpc["notifications"]["markAllRead"]>, unknown>({
  options: (trpc) => trpc.notifications.markAllRead.mutationOptions(),
  invalidates: (trpc) => [trpc.notifications.list.pathFilter()],
  errorToast: "Couldn't mark your notifications read.",
});

export const useDismissNotification = createEntityMutation<inferInput<Trpc["notifications"]["dismiss"]>, unknown>({
  options: (trpc) => trpc.notifications.dismiss.mutationOptions(),
  invalidates: (trpc) => [trpc.notifications.list.pathFilter()],
  errorToast: "Couldn't dismiss the notification.",
});
