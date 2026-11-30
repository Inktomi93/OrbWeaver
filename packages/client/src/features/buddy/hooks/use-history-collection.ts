// The Changes view's paged read (D365): a session's versions newest first, one keyset page at a time through the one
// collection machine. The server's page is its own cap, so the view asks for older pages only on a press.

import type { BuddyBranchId } from "@orb/kit/ids";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createCollectionSurface } from "#data";

type HistoryPage = inferOutput<Trpc["buddy"]["sessionHistory"]>;

export const useHistoryCollection = createCollectionSurface({
  query: (trpc: Trpc, params: { readonly sessionId: BuddyBranchId }) =>
    trpc.buddy.sessionHistory.infiniteQueryOptions(
      { sessionId: params.sessionId },
      { initialCursor: null, getNextPageParam: (page) => page.next, getPreviousPageParam: () => undefined },
    ),
  itemsOf: (page: HistoryPage) => page.entries,
  idOf: (entry) => entry.id,
});
