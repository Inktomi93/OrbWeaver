// The Corpus omnibox dispatches typed search results into readable artifact destinations.
// Disclosure comes from the response metadata; repeated prose retains every source occurrence.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { FieldSearchResult, KeywordSearchResult, SearchFallbackCause } from "@orb/contracts/search";
import { SEARCH_FALLBACK_CAUSES, SEARCH_FALLBACK_REASONS } from "@orb/contracts/search";
import { Button } from "@orb/ui/button";
import { Icon, Search } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect } from "react";
import { QueryBoundary, useEmbedderRebuild } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { collidingNameQualifiers, positionQualifier, REBUILD_JOBS_LABEL, SEARCH_PAUSED_COPY, trpcErrorReason } from "#lib";
import { openChatMoment, openConfigTo } from "#state";
import {
  CORPUS_KEYWORD_FALLBACK_TEXT,
  CORPUS_MEANING_NO_MATCH_HELP,
  CORPUS_NO_RESULT_TEXT,
  CORPUS_READ_LABELS,
  CORPUS_SEMANTIC_PAUSED_TEXT,
  CORPUS_TEXT_NO_MATCH_HELP,
  corpusLexicalNoMatchText,
  corpusResultsStatusText,
  corpusTextCoverageNoneText,
  corpusTextCoverageText,
} from "../lib/corpus-control-names.ts";
import { chatSubtitle, groupByEvidence, snippetForDisplay } from "../lib/corpus-result-text.ts";
import { CORPUS_IMAGE_LENS, CORPUS_SEARCH_TOP_N, CORPUS_SEMANTIC_RETRY_MS, isNearestOnly, resolveSearchTarget } from "../lib/corpus-search-targets.ts";
import { percent } from "../lib/corpus-vocabulary.ts";
import { CharacterHitRow, DigestHitRow, DiscoverHitRow, ImageHitRow } from "./corpus-hit-rows.tsx";
import { CorpusResultsList } from "./corpus-results-list.tsx";
import { CorpusSearchDisclosure } from "./corpus-search-disclosure.tsx";

type UnifiedResult = Exclude<inferOutput<Trpc["search"]["search"]>, KeywordSearchResult>;
/** The text matches the fallback and the text target draw: the card rows with no semantic fields. */
interface TextRows {
  readonly over: "text";
  readonly hits: FieldSearchResult["hits"];
}
type UnifiedOver = Extract<ReturnType<typeof resolveSearchTarget>, { kind: "unified" }>["over"];

// The embedder a unified search reads: the image space for pictures, the text space for everything else.
const EMBEDDER_TASK = {
  images: "imageEmbed",
  characters: "embed",
  discover: "embed",
  digests: "embed",
} as const satisfies Readonly<Record<UnifiedOver, EmbeddingTask>>;

const SKELETON_ROW_COUNT = 5;

const KEYWORD_FALLBACK_TEXT: Readonly<Record<SearchFallbackCause, string>> = CORPUS_KEYWORD_FALLBACK_TEXT;
const SEMANTIC_PAUSED_TEXT: Readonly<Record<Exclude<SearchFallbackCause, "reindexing">, string>> = CORPUS_SEMANTIC_PAUSED_TEXT;

const UNCREDITED_PASSAGES_LABEL = "Transcript passages without character credit";

/** The fallback cause a refusal reason names, or `null` for any other refusal. */
function fallbackCauseOf(reason: string | null): SearchFallbackCause | null {
  return SEARCH_FALLBACK_CAUSES.find((cause) => SEARCH_FALLBACK_REASONS[cause] === reason) ?? null;
}

export interface CorpusSearchResultsProps {
  readonly query: string;
  readonly targetId: string;
  readonly retainFinderScroll?: boolean;
  /** Ask the unified targets for a cross-encoder rerank. The lexical text target has none. */
  readonly rerank?: boolean;
  /** Switch this surface to the lexical text target, which still answers while vector search is paused. Absent: the
   *  surface has no target picker, so a paused search offers no switch. */
  readonly onTextInstead?: (() => void) | undefined;
}

/** Dispatch to the engine the active target names — the unified `search.search`, or the lexical `fields`. */
export function CorpusSearchResults({ query, targetId, retainFinderScroll = false, rerank = false, onTextInstead }: CorpusSearchResultsProps): ReactElement {
  const target = resolveSearchTarget(targetId);
  // The contract refuses an empty query, and a debounced query is empty until typing settles; nothing is read until it is not.
  if (query.trim() === "") {
    return <SkeletonRows count={SKELETON_ROW_COUNT} shape="avatar-row" />;
  }
  if (target.kind === "fields") {
    return <FieldsResults query={query} label={target.label} retainFinderScroll={retainFinderScroll} />;
  }
  return (
    <UnifiedResults
      query={query}
      over={target.over}
      label={target.label}
      retainFinderScroll={retainFinderScroll}
      rerank={rerank}
      onTextInstead={onTextInstead}
    />
  );
}

/** Run the unified search for the active target + render the discriminated result. */
function UnifiedResults({
  query,
  over,
  label,
  retainFinderScroll,
  rerank,
  onTextInstead,
}: {
  readonly query: string;
  readonly over: UnifiedOver;
  readonly label: string;
  readonly retainFinderScroll: boolean;
  readonly rerank: boolean;
  readonly onTextInstead: (() => void) | undefined;
}): ReactElement {
  return (
    <QueryBoundary
      fallback={<SkeletonRows count={SKELETON_ROW_COUNT} shape="avatar-row" />}
      renderError={(error, retry): ReactElement => {
        const cause = fallbackCauseOf(trpcErrorReason(error));
        if (cause !== null) {
          return <SearchPaused cause={cause} over={over} onTextInstead={onTextInstead} retry={retry} />;
        }
        return <QueryErrorState label={CORPUS_READ_LABELS.search} onRetry={retry} />;
      }}
      resetKeys={[query.trim(), over, rerank]}
    >
      <UnifiedResultsRead label={label} over={over} query={query} rerank={rerank} retainFinderScroll={retainFinderScroll} />
    </QueryBoundary>
  );
}

function UnifiedResultsRead({
  query,
  over,
  label,
  retainFinderScroll,
  rerank,
}: {
  readonly query: string;
  readonly over: UnifiedOver;
  readonly label: string;
  readonly retainFinderScroll: boolean;
  readonly rerank: boolean;
}): ReactElement {
  const trpc = useTRPC();
  const trimmed = query.trim();
  const { data: shown } = useSuspenseQuery(
    trpc.search.search.queryOptions(
      {
        query: trimmed,
        topN: CORPUS_SEARCH_TOP_N,
        over,
        scope: { kind: "owner" },
        ...(rerank ? { rerank } : {}),
        ...(over === "images" ? { lens: CORPUS_IMAGE_LENS } : {}),
      },
      // Keyword matches stand in until semantic search can serve; asking again turns the list semantic with no reload.
      { refetchInterval: (read) => (read.state.data !== undefined && "retrieval" in read.state.data ? CORPUS_SEMANTIC_RETRY_MS : false) },
    ),
  );

  if ("retrieval" in shown) {
    return cardTextHits({
      lead: (
        <Text data-slot="search-keyword-fallback" data-cause={shown.cause} role="status" voice="gloss">
          {KEYWORD_FALLBACK_TEXT[shown.cause]}
        </Text>
      ),
      result: shown,
      label,
      query: trimmed,
      retainFinderScroll,
    });
  }

  const resultCount = shown.hits.length + (shown.over === "discover" ? shown.standaloneSegments.length : 0);
  if (resultCount === 0) {
    return (
      <>
        <CorpusSearchDisclosure result={shown} />
        <NoMatches label={label} query={trimmed} lexical={false} />
      </>
    );
  }

  // COSINE ALWAYS ANSWERS (side-eye corpus re-pass #3, P2-B). `zzqqxwvfoobarbaz` returned twenty rows and
  // the live region announced them as results: the surface structurally could not reach a "nothing here is
  // close" state, because a nearest-neighbour engine has no empty arm. It says so now instead — and it says
  // it WITHOUT hiding a row, which the measurement beside `CORPUS_NEAREST_ONLY_BELOW` is the receipt for.
  const relevances = relevancesOf(shown);
  const nearestOnly = isNearestOnly(over, relevances);

  return (
    <ResultsView
      note={null}
      status={<ResultsStatus count={resultCount} label={label} nearestOnly={nearestOnly} />}
      disclosure={<CorpusSearchDisclosure result={shown} />}
      banner={nearestOnly ? <NearestOnlyBanner best={Math.max(...relevances)} /> : null}
      label={label}
      retainFinderScroll={retainFinderScroll}
      data={shown}
    />
  );
}

/** One answer's frame: a note, the status, the disclosure, the banner, then the result list. The semantic answer and the
 *  text fallback both draw it, each slot in its own place, so the flip from one to the other keeps the list and its rows
 *  mounted and a keyboard user's place in them. */
function ResultsView({
  note,
  status,
  disclosure,
  banner,
  label,
  retainFinderScroll,
  data,
}: {
  readonly note: ReactElement | null;
  readonly status: ReactElement;
  readonly disclosure: ReactElement | null;
  readonly banner: ReactElement | null;
  readonly label: string;
  readonly retainFinderScroll: boolean;
  readonly data: UnifiedResult | TextRows;
}): ReactElement {
  return (
    <>
      {note}
      {status}
      {disclosure}
      {banner}
      <CorpusResultsList label={label} retainFinderScroll={retainFinderScroll}>
        <ResultBranch data={data} />
      </CorpusResultsList>
    </>
  );
}

/** A target with no keyword index refuses while semantic search cannot serve it: say why, and offer the ways on: an
 *  index's jobs while one builds, and the text search, which does not wait on the index. The server answers at once, so
 *  this asks again on a timer until the search is semantic. */
function SearchPaused({
  cause,
  over,
  onTextInstead,
  retry,
}: {
  readonly cause: SearchFallbackCause;
  readonly over: UnifiedOver;
  readonly onTextInstead: (() => void) | undefined;
  readonly retry: () => void;
}): ReactElement {
  const trpc = useTRPC();
  const building = cause === "indexing" || cause === "reindexing";
  const rebuild = useEmbedderRebuild(trpc, cause === "reindexing", EMBEDDER_TASK[over]);
  useEffect(() => {
    const timer = globalThis.setTimeout(retry, CORPUS_SEMANTIC_RETRY_MS);
    return (): void => globalThis.clearTimeout(timer);
  }, [retry]);
  return (
    <Stack data-slot="search-paused" data-cause={cause} data-rebuild={cause === "reindexing" ? (rebuild ?? "unknown") : undefined} gap="field">
      <Text role="status" voice="gloss">
        {cause === "reindexing" ? SEARCH_PAUSED_COPY[rebuild ?? "unknown"] : SEMANTIC_PAUSED_TEXT[cause]}
      </Text>
      <Row wrap={true} gap="field">
        {building ? (
          <Button variant="outline" onClick={(): void => openConfigTo("workloads", "jobs")} size="sm" type="button">
            {REBUILD_JOBS_LABEL}
          </Button>
        ) : null}
        {onTextInstead === undefined ? null : (
          <Button variant="ghost" onClick={onTextInstead} size="sm" type="button">
            {SEARCH_PAUSED_COPY.textInstead}
          </Button>
        )}
      </Row>
    </Stack>
  );
}

/** The RESULT list's own live region (side-eye re-pass B3). The only status this surface announced was the
 *  shared `Autocomplete`'s, which counts SUGGESTIONS — so a screen reader heard "2 results" over twenty
 *  rendered hits, and "0 results" while resting over a 200-row catalog. This one counts what the list
 *  actually renders, and names the target so two targets' counts can't be confused for one number. */
function ResultsStatus({ count, label, nearestOnly }: { readonly count: number; readonly label: string; readonly nearestOnly: boolean }): ReactElement {
  return (
    <Text as="span" className="sr-only" role="status">
      {/* A LISTENER GETS THE SAME CAVEAT THE READER GETS (P2-B). The banner below is visual; announcing
          "20 results" beside it would tell a screen-reader user the opposite of what the screen says. */}
      {corpusResultsStatusText(count, label, nearestOnly)}
    </Text>
  );
}

/** THE HONEST BANNER OVER A NEAREST-ONLY LIST (P2-B). Degraded, never absolute: the measurement in
 *  `CORPUS_NEAREST_ONLY_BELOW` shows a low-scoring set can still be the right answer (a coherent off-topic
 *  query scores BELOW gibberish on the digest index), so this states the ceiling and leaves the reading to
 *  the reader — the `evidenceScent` voice, which is this surface's spelling for "what exists vs what is
 *  under it". The percent is the surface's one similarity spelling. */
function NearestOnlyBanner({ best }: { readonly best: number }): ReactElement {
  return (
    <Text data-slot="search-nearest-only" voice="gloss">
      Nothing matched strongly: these are the nearest, at {percent(best)} or less.
    </Text>
  );
}

/** Every rendered hit's relevance. Per branch on purpose: `hits` is a union of arrays, which cannot be
 *  mapped as one, and the two targets this surface never requests carry no relevance at all. */
function relevancesOf(data: UnifiedResult): number[] {
  if (data.over === "characters") {
    return data.hits.map((hit) => hit.relevance);
  }
  if (data.over === "discover") {
    return [...data.hits.map((hit) => hit.relevance), ...data.standaloneSegments.map((segment) => segment.relevance)];
  }
  if (data.over === "digests") {
    return data.hits.map((hit) => hit.relevance);
  }
  if (data.over === "images") {
    return data.hits.map((hit) => hit.relevance);
  }
  return [];
}

/** The lexical BM25 surface (`search.fields`) — each hit arrives named by the server's owner-scoped read. */
function FieldsResults({
  query,
  label,
  retainFinderScroll,
}: {
  readonly query: string;
  readonly label: string;
  readonly retainFinderScroll: boolean;
}): ReactElement {
  return (
    <QueryBoundary
      fallback={<SkeletonRows count={SKELETON_ROW_COUNT} shape="avatar-row" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="the text search" onRetry={retry} />}
      resetKeys={[query.trim()]}
    >
      <FieldsResultsRead label={label} query={query} retainFinderScroll={retainFinderScroll} />
    </QueryBoundary>
  );
}

function FieldsResultsRead({
  query,
  label,
  retainFinderScroll,
}: {
  readonly query: string;
  readonly label: string;
  readonly retainFinderScroll: boolean;
}): ReactElement {
  const trpc = useTRPC();
  const trimmed = query.trim();
  const { data: hits } = useSuspenseQuery(trpc.search.fields.queryOptions({ query: trimmed, topN: CORPUS_SEARCH_TOP_N }));
  return cardTextHits({ lead: null, result: hits, label, query: trimmed, retainFinderScroll });
}

/** Text matches from the lexical index: the text target's answer, and a card search's fallback while semantic search cannot
 *  serve. `lead` is the fallback's cause line. A plain function, not a component, so its frame is the semantic answer's
 *  own `ResultsView` at the same place in the tree. */
function cardTextHits({
  lead,
  result: hits,
  label,
  query: trimmed,
  retainFinderScroll,
}: {
  readonly lead: ReactElement | null;
  readonly result: FieldSearchResult;
  readonly label: string;
  readonly query: string;
  readonly retainFinderScroll: boolean;
}): ReactElement {
  if (hits.hits.length === 0) {
    return (
      <>
        <Stack gap="field">
          {lead}
          <Text voice="gloss">{corpusTextCoverageNoneText(hits.coverage.indexedCharacters)}</Text>
        </Stack>
        <NoMatches label={label} query={trimmed} lexical={true} />
      </>
    );
  }
  // The lexical branch is never "nearest only": BM25 is an unbounded per-query score, not a similarity, so there is no
  // band to compare it against (the same reason its rows print no percent).
  return (
    <ResultsView
      note={
        <Stack gap="field">
          {lead}
          <Text voice="gloss">{corpusTextCoverageText(hits.hits.length, hits.coverage.matchingCharacters, hits.coverage.indexedCharacters)}</Text>
        </Stack>
      }
      status={<ResultsStatus count={hits.hits.length} label={label} nearestOnly={false} />}
      disclosure={null}
      banner={null}
      label={label}
      retainFinderScroll={retainFinderScroll}
      data={{ over: "text", hits: hits.hits }}
    />
  );
}

/** The empty state TEACHES THE ENGINE (side-eye re-pass C8). "Nothing matched" alone leaves a reader with
 *  no next move and no way to know why a phrase that is definitely in their library found nothing — the two
 *  engines behind this one box answer different questions, and only the lexical one cares about exact
 *  words. The second line names the engine and the next thing to try. */
function NoMatches({ label, query, lexical }: { readonly label: string; readonly query: string; readonly lexical: boolean }): ReactElement {
  const headline = lexical ? corpusLexicalNoMatchText(label, query) : CORPUS_NO_RESULT_TEXT;
  const help = lexical ? CORPUS_TEXT_NO_MATCH_HELP : CORPUS_MEANING_NO_MATCH_HELP;
  return (
    <Stack align="center" padding="block" gap="field">
      <Icon icon={Search} size="lg" />
      <Text>{headline}</Text>
      <Text voice="gloss">{help}</Text>
    </Stack>
  );
}

/** One row per branch, discriminated on `over`. The corpus omnibox only asks for four targets; the wider
 *  union's remaining targets (entities/corpus/documents) are never requested here, so they fall to a note. */
function ResultBranch({ data }: { readonly data: UnifiedResult | TextRows }): ReactElement {
  if (data.over === "text") {
    // The same rows the characters arm draws, so the flip from the text fallback to semantic keeps every row mounted.
    return (
      <>
        {data.hits.map((hit, index) => (
          <Stack key={hit.characterId} role="listitem">
            <CharacterHitRow characterId={hit.characterId} name={hit.name} avatarHash={hit.avatarHash} genre={null} tone={null} pitch={null} rank={index + 1} />
          </Stack>
        ))}
      </>
    );
  }
  if (data.over === "characters") {
    return (
      <>
        {data.hits.map((hit, index) => (
          <Stack key={hit.characterId} role="listitem">
            <CharacterHitRow
              characterId={hit.characterId}
              name={hit.name}
              avatarHash={hit.avatarHash}
              genre={hit.genre}
              tone={hit.tone}
              pitch={hit.elevatorPitch}
              rank={index + 1}
            />
          </Stack>
        ))}
      </>
    );
  }
  if (data.over === "discover") {
    // Two passages from rooms with one title: the row prints its position, so the position joins its name.
    const segmentQualifiers = collidingNameQualifiers(
      data.standaloneSegments.map((segment) => segment.chatTitle ?? "Untitled chat"),
      data.standaloneSegments.map((_segment, index) => positionQualifier(index + 1)),
    );
    return (
      <>
        {data.hits.map((hit, index) => (
          <DiscoverHitRow hit={hit} key={hit.characterId} rank={index + 1} />
        ))}
        {data.standaloneSegments.length > 0 ? (
          // The caption names a list of its own, so it is not counted as one of the results above it.
          <Stack gap="row" role="listitem">
            <Text voice="gloss">{UNCREDITED_PASSAGES_LABEL}</Text>
            <Stack aria-label={UNCREDITED_PASSAGES_LABEL} gap="row" role="list">
              {data.standaloneSegments.map((segment, index) => (
                <Stack key={segment.source.rowId} role="listitem">
                  <ListRow
                    clickable={true}
                    onClick={(): void => openChatMoment(segment.chatId, { kind: "source", source: segment.source })}
                    title={segment.chatTitle ?? "Untitled chat"}
                    meta={segmentQualifiers[index] ?? String(index + 1)}
                    metaQualifiesTitle={segmentQualifiers[index] !== undefined}
                    subtitle={snippetForDisplay(segment.snippet)}
                    subtitleWrap={true}
                  />
                </Stack>
              ))}
            </Stack>
          </Stack>
        ) : null}
      </>
    );
  }
  if (data.over === "digests") {
    const digestQualifiers = collidingNameQualifiers(
      data.hits.map((hit) => chatSubtitle(hit.chatTitle, hit.scopedCharacterName)),
      data.hits.map((_hit, index) => positionQualifier(index + 1)),
    );
    return (
      <>
        {[
          ...groupByEvidence(
            data.hits.map((hit, index) => ({ hit, rank: index + 1, titleQualifier: digestQualifiers[index] })),
            ({ hit }) => hit.text,
          ),
        ].map(([text, occurrences]) => (
          <Stack key={text} gap="row" role="listitem">
            {occurrences.length > 1 ? <Text voice="gloss">{snippetForDisplay(text)}</Text> : null}
            {occurrences.map(({ hit, rank, titleQualifier }) => (
              <DigestHitRow
                key={`${hit.blockKey.chatId}-${hit.blockKey.scopedCharacterId}-${hit.blockKey.tier}-${hit.blockKey.blockIdx}`}
                hit={hit}
                rank={rank}
                titleQualifier={titleQualifier}
                grouped={occurrences.length > 1}
              />
            ))}
          </Stack>
        ))}
      </>
    );
  }
  if (data.over === "images") {
    return (
      <>
        {data.hits.map((hit, index) => (
          <Stack key={hit.assetId} role="listitem">
            <ImageHitRow hit={hit} rank={index + 1} />
          </Stack>
        ))}
      </>
    );
  }
  return <Text>This search target is not shown in the corpus navigator.</Text>;
}
