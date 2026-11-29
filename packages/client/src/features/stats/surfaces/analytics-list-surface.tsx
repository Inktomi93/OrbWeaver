// The Analytics list reads owner-scoped leaderboard rows with server name search and sort keys from
// LEADERBOARD_SORTS/ANALYTICS_SORT_OPTIONS. Selection drills stats into Content; this section has no
// create action.
//
// Search must reach beyond the page cap, not filter only loaded rows. analytics-search-store lets the band
// census and surface rows read the same narrowed query; the deferred key retains rows while the next
// request resolves (a deferred key under the boundary). VirtualList bounds DOM and emits list semantics, while useLeaderboardRoving gives row
// bodies one tab stop with Arrow/Home/End navigation.

import type { CharacterId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { ChartColumn, Icon, Search } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { shownValue, Text } from "@orb/ui/text";
import { Toggle } from "@orb/ui/toggle";
import { ToggleGroup } from "@orb/ui/toggle-group";
import { VirtualList } from "@orb/ui/virtual-list";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useDeferredValue, useRef, useState } from "react";
import { CHARACTER_SEARCH_NAME, LibraryRow, ListPage } from "#components";
import type { CollectionSurface, Trpc } from "#data";
import { COLLECTION_FETCH_BATCH, createCollectionSurface, QueryErrorState, SkeletonRows, useTRPC } from "#data";
import { CLEAR_SEARCH_NAME, characterRowQualifier, ESTIMATED_ROW_PX, NO_MATCHES_TITLE, surfaceDeferredFailure, testId, useFocusListArrival } from "#lib";
import { selectAnalyticsCharacterFromList, setAnalyticsSearchQuery, useAnalyticsSearchQuery, useSelectedAnalyticsCharacterId } from "#state";
import { ANALYTICS_LEADERBOARD_LOAD_MORE_FAILED_TEXT, ANALYTICS_NO_ACTIVITY_TEXT, leaderboardProgressText } from "../lib/analytics-copy.ts";
import { ANALYTICS_LEADERBOARD_NAME, ANALYTICS_LEADERBOARD_READ_LABEL, analyticsSortName } from "../lib/analytics-names.ts";
import { ANALYTICS_DEFAULT_SORT, ANALYTICS_SORT_OPTIONS, formatCompactNoun, formatDurationMs, formatTokens } from "../lib/analytics-view-model.ts";
import { LEADERBOARD_ROW_ATTR } from "../lib/leaderboard-row-attr.ts";
import { useLeaderboardRoving } from "../lib/use-leaderboard-roving.ts";

// The sort-id union derived from the shared vocabulary (a local, non-exported alias — §7.4
// homes EXPORTED types in a contract home; this list-only union has no cross-boundary consumer).
type SortId = (typeof ANALYTICS_SORT_OPTIONS)[number]["id"];

// The leaderboard page + row shapes, inferred off the verb's own output (local aliases — the page is
// contract-owned; this only names the inferred shape for the body's props).
type LeaderboardPage = inferOutput<Trpc["stats"]["leaderboard"]>;
type LeaderboardPageRow = LeaderboardPage["rows"][number];

const SKELETON_ROW_COUNT = 6;

interface LeaderboardParams {
  readonly sort: SortId;
  readonly search: string;
}

// The ranking pages by how many rows the pages before it returned, and every page reports the whole ranking's size,
// so the foot line can say how far the walk has got against it.
const useLeaderboardCollection = createCollectionSurface({
  query: (trpc: Trpc, params: LeaderboardParams) =>
    trpc.stats.leaderboard.infiniteQueryOptions(
      { sort: params.sort, limit: COLLECTION_FETCH_BATCH, ...(params.search === "" ? {} : { search: params.search }) },
      {
        initialCursor: 0,
        getNextPageParam: (lastPage, allPages) => {
          const loaded = allPages.reduce((count, loadedPage) => count + loadedPage.rows.length, 0);
          return loaded < lastPage.total && lastPage.rows.length > 0 ? loaded : undefined;
        },
        getPreviousPageParam: () => undefined,
      },
    ),
  itemsOf: (page: LeaderboardPage) => page.rows,
  idOf: (row: LeaderboardPageRow) => row.characterId,
  totalOf: (page: LeaderboardPage) => page.total,
});

export function AnalyticsListSurface(): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusListArrival(surfaceRef);
  const [sort, setSort] = useState<SortId>(ANALYTICS_DEFAULT_SORT);
  const search = useAnalyticsSearchQuery();

  return (
    <ListPage
      body="bounded"
      data-testid={testId("analyticsListSurface")}
      filters={
        <ToggleGroup
          aria-label="Sort characters"
          fill={true}
          data-testid={testId("analyticsLeaderboardSort")}
          value={[sort]}
          onValueChange={(picked): void => setSort((picked[0] ?? ANALYTICS_DEFAULT_SORT) as SortId)}
        >
          {ANALYTICS_SORT_OPTIONS.map((option) => (
            <Toggle key={option.id} value={option.id} aria-label={analyticsSortName(option.label)}>
              {option.label}
            </Toggle>
          ))}
        </ToggleGroup>
      }
      ref={surfaceRef}
      // The search is the reach past the page cap; the sort orders the page that comes back.
      search={<Input aria-label={CHARACTER_SEARCH_NAME} onValueChange={setAnalyticsSearchQuery} placeholder={CHARACTER_SEARCH_NAME} value={search} />}
      skipTo="Skip to characters"
    >
      <LeaderboardRows sort={sort} search={search} />
    </ListPage>
  );
}

function LeaderboardRows({ sort, search }: { readonly sort: SortId; readonly search: string }): ReactElement {
  // The roving container is the ALWAYS-MOUNTED wrapper below, not the rows arm: the rows appear on a later
  // commit (the query resolves after the skeleton), and a ref attached only to that arm is null when the
  // hook's mount effect runs. The wrapper is stable, so its `childList`/`tabindex` observer catches the
  // windowed rows the moment `VirtualList` mounts them.
  const rowsRef = useRef<HTMLDivElement>(null);
  useLeaderboardRoving(rowsRef);
  // A search keystroke re-keys the page. The collection keeps the prior rows on screen while the next page
  // loads, so only the first load shows the skeleton.
  const trimmed = useDeferredValue(search.trim());
  const deferredSort = useDeferredValue(sort);
  // The bounded height is this wrapper's — `VirtualList` throws at mount on an unbounded scroll element — and
  // it is also the roving container (the Arrow-key contract over the windowed row bodies).
  return (
    <Stack ref={rowsRef} minHeight="shrinks" grow={true}>
      <LeaderboardPageRows sort={deferredSort} trimmed={trimmed} />
    </Stack>
  );
}

function LeaderboardPageRows({ sort, trimmed }: { readonly sort: SortId; readonly trimmed: string }): ReactElement {
  const trpc = useTRPC();
  const selectedId = useSelectedAnalyticsCharacterId();
  const collection = useLeaderboardCollection({ trpc }, { sort, search: trimmed });
  if (collection.isPending) {
    return <SkeletonRows count={SKELETON_ROW_COUNT} shape="avatar-row" />;
  }
  if (collection.error !== null && collection.items.length === 0) {
    return <QueryErrorState label={ANALYTICS_LEADERBOARD_READ_LABEL} onRetry={collection.refetch} />;
  }
  return <LeaderboardBody collection={collection} selectedId={selectedId} trimmed={trimmed} />;
}

function LeaderboardBody({
  collection,
  selectedId,
  trimmed,
}: {
  readonly collection: CollectionSurface<LeaderboardPageRow, CharacterId>;
  readonly selectedId: CharacterId | null;
  readonly trimmed: string;
}): ReactElement {
  const rows = collection.items;
  if (rows.length === 0) {
    return trimmed === "" ? (
      // No action: activity rolls up from chatting, and this read-only pane has no verb that makes any.
      <EmptyState action={null} icon={<Icon icon={ChartColumn} size="lg" />} title={ANALYTICS_NO_ACTIVITY_TEXT} />
    ) : (
      <EmptyState
        action={
          <Button variant="outline" size="sm" onClick={(): void => setAnalyticsSearchQuery("")}>
            {CLEAR_SEARCH_NAME}
          </Button>
        }
        description={`No character matches "${trimmed}".`}
        icon={<Icon icon={Search} size="lg" />}
        title={NO_MATCHES_TITLE}
      />
    );
  }

  const total = collection.totalCount ?? rows.length;
  const moreToLoad = rows.length < total;
  // A failed page, whether the scroll or the Retry press asked for it, leaves the rows shown and says so beside the walk.
  const loadMoreFailed = collection.error !== null || collection.loadMoreFailed;

  return (
    <Stack minHeight="shrinks" height="fill">
      <VirtualList
        aria-label={ANALYTICS_LEADERBOARD_NAME}
        height="fill"
        {...collection.listProps}
        estimateSize={(): number => ESTIMATED_ROW_PX.ranked}
        fadeEdge={true}
        gapToken="row"
        items={rows}
        renderItem={(row, index): ReactElement => {
          // The library row's qualifier: the handle, only where the server says another character shares the name.
          const qualifier = characterRowQualifier(row);
          return (
            // The wrapper names the row's character, so Back from its drill can hand focus back to it.
            <Stack {...{ [LEADERBOARD_ROW_ATTR]: row.characterId }}>
              <LibraryRow
                data-testid={testId("analyticsLeaderboardRow")}
                leading={
                  // A fixed track, so a two-digit rank leaves the names where a one-digit rank put them.
                  <Text voice="datum" ink="muted" width="control" textAlign="center">
                    {index + 1}
                  </Text>
                }
                onSelect={(): void => selectAnalyticsCharacterFromList(row.characterId)}
                selected={selectedId === row.characterId}
                subtitle={`${formatCompactNoun(row.assistantTurns, "reply", "replies")} · ${formatDurationMs(row.totalGenTimeMs)}`}
                subtitleStep="label"
                title={row.name}
                {...(qualifier === undefined ? {} : { titleQualifier: qualifier })}
                trailing={
                  <Text voice="datumMono" whitespace="nowrap">
                    {shownValue(formatTokens(row.tokensOut, row.tokensOutProvenance))}
                  </Text>
                }
              />
            </Stack>
          );
        }}
      />
      {moreToLoad || loadMoreFailed ? (
        <Row align="center" className="shrink-0" gap="field" justify="center" wrap={true}>
          <Text as="span" voice="gloss">
            {leaderboardProgressText(rows.length, total)}
          </Text>
          {loadMoreFailed ? (
            <>
              <Text role="alert" voice="gloss">
                {ANALYTICS_LEADERBOARD_LOAD_MORE_FAILED_TEXT}
              </Text>
              <Button
                variant="outline"
                size="sm"
                onClick={(): void => {
                  collection.loadMore().catch(surfaceDeferredFailure);
                }}
              >
                Retry
              </Button>
            </>
          ) : null}
        </Row>
      ) : null}
    </Stack>
  );
}
