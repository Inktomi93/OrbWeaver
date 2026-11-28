// useAnalyticsCensus — the leaderboard's ONE census read: the ranked total the band and the phone title state. Its own
// module because it has TWO readers: the LIST chrome band (`hooks/use-analytics-list-header.tsx`) and the phone
// topbar's screen title (`lib/analytics-selection-title.ts`), where the count lives once the ONE-NAME rule (shell.css)
// sheds the band's title.

import { useGatedQuery, useTRPC } from "#data";
import { useAnalyticsSearchQuery } from "#state";
import { ANALYTICS_DEFAULT_SORT } from "../lib/analytics-view-model.ts";

/** The census reads one ranked row: the verb returns the whole ranked total beside any page, and the list pages itself. */
const CENSUS_ROWS = 1;

/**
 * The ranked total, never the length of a page: the list loads past its first page, so a count of loaded rows is a
 * walk position, not a fact about the library. It answers off the same lens as the rows: the search lives in
 * `analytics-search-store` so a reader in another part of the tree narrows with them, and under a search `total` is the
 * match count.
 *
 * `undefined` until the read lands — the honest "not read yet"; the band's `?? 0` renders nothing either way.
 * `enabled: false` fetches nothing: the phone-title reader runs while another Corpus mode is active.
 */
export function useAnalyticsCensus(enabled = true): number | undefined {
  const trpc = useTRPC();
  const trimmed = useAnalyticsSearchQuery().trim();
  const { data: page } = useGatedQuery(enabled ? ANALYTICS_DEFAULT_SORT : null, (sort) =>
    trpc.stats.leaderboard.queryOptions({ sort, limit: CENSUS_ROWS, ...(trimmed === "" ? {} : { search: trimmed }) }),
  );
  return page?.total;
}
