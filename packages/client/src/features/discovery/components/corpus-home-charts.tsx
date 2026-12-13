// The Corpus overview's ANALYSIS SUB-SECTIONS — apart from corpus-home-surface:
// the keyword explorer (`topKeywords` → `cooccurringKeywords`) and story-time theme
// drift (`themeDrift`, scene↔arc, folded into the viewer's months). Each level/keyword switch is a plain
// refetching query (no whole-overview re-suspend).
//
// TWO BLOCKS LEFT THIS FILE ON 2026-08-18 (corpus forensics R4), and neither is coming back as a chart:
// "All story themes" was a bar list of the same clusters the overview's theme ROWS carry — the rows are
// clickable and the bars were not, so the rows absorbed it and are no longer capped. The "Catalog" facet
// bars (Genres · Tones · Top tags) restated the browse view's own facet SELECTS, counts and all, which
// narrow the list instead of merely describing it. What survives here answers a question nothing else does.
//
// EVERY BLOCK HERE RENDERS NOTHING WHEN IT HAS NOTHING (program #102 corpus leg, issue #127). It used to
// render its `<Section>` band plus a muted "No … computed yet." line, which is how an un-analysed library
// produced seven true sentences saying nothing down one pane. The single place that reports what has not
// run is now the READINESS RAIL on the overview, once, with each pass's real completeness beside it — so a
// block with no data is simply absent, and the absence is already explained above it. A `null` return is
// therefore the DESIGN, not a missing empty state.
//
// "STORY THEMES", never a bare "themes": the discovery domain's distillation output shares a word with the
// app's colour themes and the owner has been caught by that once. The `level` axis vocabulary
// (scene / arc) is unchanged — it is the domain's own.

import type { ThemeLevel } from "@orb/contracts/discovery";
import { Badge } from "@orb/ui/badge";
import { BarList } from "@orb/ui/bar-list";
import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import type { SelectItems } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useDeferredValue, useState } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { testId, timeLib } from "#lib";
import { selectCorpusArtifact } from "#state";
import { chartLabelWithDenominator, chartSpread, toBarItems, topRanked } from "../lib/corpus-charts.ts";
import { CORPUS_PARAM_NAMES, CORPUS_READ_LABELS, CORPUS_STAGE_LABELS } from "../lib/corpus-control-names.ts";
import { localThemeDrift } from "../lib/story-time-folds.ts";
import { CorpusComputedStamp } from "./corpus-computed-stamp.tsx";
import { ParamSelect, ParamToggle } from "./corpus-controls.tsx";

const NO_KEYWORD = "";
const SKELETON_ROW_COUNT = 3;
/**
 * How many keyword bars the chart DRAWS (side-eye populated arm 2026-08-23, [P2-3]).
 *
 * The un-capped series measured a 869×1,616px canvas on the audited library — 1,727px of a 3,824px page,
 * 45% of the surface, and a framebuffer census read 30.08% accent across that band against the §14
 * physics-4 cap of 10%. It bought nothing: the 50 values ran 6 down to 2, so every bar was 72-100% of its
 * track and none was distinguishable from its neighbour — the numeral at the bar end was the only readable
 * datum, which is a TABLE wearing a chart's pixels. It was also the single largest contributor to the
 * 287ms main-thread block on section entry (#556, ECharts in-frame).
 *
 * Twelve is where a ranked bar list stops being a wall and the top of the distribution is still legible;
 * the SELECT below still offers all fifty, so nothing became unreachable — only un-drawn.
 */
const KEYWORD_BAR_CAP = 12;
const LEVEL_OPTIONS = [
  { value: "scene", label: "Scenes" },
  { value: "arc", label: "Arcs" },
] as const;

/** The keyword explorer — `topKeywords` as a bar-list, and picking one drills its `cooccurringKeywords`.
 *  The read sits under its own boundary, so the overview's masthead and rail settle without it; the overview
 *  reads the same cache entry for the rail's keyword row (#269). */
export function KeywordExplorer(): ReactElement {
  return (
    // PENDING IS NOT ABSENCE: the block holds its place with the shared skeleton rather than materialising
    // under the reader's scroll position. A block with no data still renders nothing — the rail says why.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={SKELETON_ROW_COUNT} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={CORPUS_READ_LABELS.topKeywords} onRetry={retry} />}
    >
      <KeywordExplorerRead />
    </QueryBoundary>
  );
}

function KeywordExplorerRead(): ReactElement | null {
  const trpc = useTRPC();
  const { data: top } = useSuspenseQuery(trpc.discovery.topKeywords.queryOptions());
  const [keyword, setKeyword] = useState(NO_KEYWORD);

  if (top.length === 0) {
    return null;
  }

  const items: SelectItems = [
    { value: NO_KEYWORD, label: "Explore a keyword…" },
    ...top.map((row) => ({ value: row.keyword, label: `${row.keyword} (${row.count})` })),
  ];
  // The CHART is capped; the SELECT below is not. That asymmetry is the point of [P2-3]: the wall was
  // pixels, not reach, so the head is drawn and the whole series stays one click away.
  const drawn = topRanked(top, (row) => row.count, KEYWORD_BAR_CAP);

  return (
    <Section kicker={CORPUS_STAGE_LABELS.keywords} level={2}>
      <Stack data-testid={testId("corpusKeywordExplorer")} gap="block">
        {/* Above the bars, as every other Corpus list carries it: under the chart it sat directly over the "Cooccurs with" picker and read as that picker's caption. */}
        <CorpusComputedStamp rows={top} />
        <BarList
          // `quiet`: keyword frequency is REFERENCE data at the foot of the overview, and `accent` here is
          // literally `color.primary` — a full-height accent series is the surface's whole "look here"
          // budget spent as a default fill (§14 physics 4).
          //
          // …and the TEAL that `quiet` resolves is RATIFIED, not a drift (owner ruling 2026-08-23,
          // se-verify-4 N4). The ruling's full text lives with the count-data-as-bars law it qualifies
          // (`../lib/corpus-charts.ts`); the one-line version is that the categorical ramp is deliberately
          // not this surface's accent, because ember bars are what produced the 28.69%-accent finding.
          intent="quiet"
          items={toBarItems(
            drawn.rows,
            (row) => row.keyword,
            (row) => row.count,
          )}
          // THE SPREAD RIDES THE NAME (side-eye se-verify-4 N5). Twelve bars running 6→4 are all 67-100% of
          // their track — an accurate picture of a flat distribution that reads as a broken chart, because
          // nothing said how little ground it covers. `chartSpread` carries the argument; the short version
          // is that widening the window makes it flatter (the full series is 6..2) and demoting to text
          // would reverse the count-data-as-bars ruling on a shape that is only flat on THIS library.
          label={`${chartLabelWithDenominator("Top keywords", drawn.rows.length, drawn.total, "keywords")} · ${chartSpread(
            drawn.rows.map((row) => row.count),
            "uses",
          )}`}
        />
        <ParamSelect items={items} label={CORPUS_PARAM_NAMES.cooccursWith} onValueChange={setKeyword} value={keyword} />
        {keyword === NO_KEYWORD ? null : (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={(): void =>
                selectCorpusArtifact({
                  kind: "keyword",
                  keyword,
                  frequency: top.find((row) => row.keyword === keyword)?.count ?? null,
                  frequencyScope: "solo tier-zero digest keyword profiles",
                })
              }
            >
              Read keyword sources
            </Button>
            <QueryBoundary
              resetKeys={[keyword]}
              fallback={<SkeletonRows count={SKELETON_ROW_COUNT} shape="line" />}
              renderError={(_error, retry): ReactElement => <QueryErrorState label="the cooccurrences" onRetry={retry} />}
            >
              <CooccurringKeywords keyword={keyword} />
            </QueryBoundary>
          </>
        )}
      </Stack>
    </Section>
  );
}

function CooccurringKeywords({ keyword }: { readonly keyword: string }): ReactElement | null {
  const trpc = useTRPC();
  const { data: cooccurring } = useSuspenseQuery(trpc.discovery.cooccurringKeywords.queryOptions({ keyword }));

  if (cooccurring.length === 0) {
    // The ONE surviving note in this file, and it earns its place: the user PICKED this keyword, so an
    // empty result is an answer to a question they just asked, not an un-run pass.
    return <MutedLine>{`Nothing co-occurs with “${keyword}” yet.`}</MutedLine>;
  }
  return (
    <Stack gap="field">
      <BarList
        // Same accent-budget arm as the chart above it — this is the answer to the reader's own question,
        // not the surface's focal.
        intent="quiet"
        items={toBarItems(
          cooccurring,
          (row) => row.keyword,
          (row) => row.count,
        )}
        label={`Co-occurs with ${keyword}`}
      />
      <CorpusComputedStamp rows={cooccurring} />
      <Stack gap="row" role="list">
        {cooccurring.map((row) => (
          <Stack key={row.keyword} role="listitem">
            <ListRow
              clickable={true}
              title={row.keyword}
              subtitle={`${row.count} co-occurrences with ${keyword}`}
              onClick={(): void =>
                selectCorpusArtifact({
                  kind: "keyword",
                  keyword: row.keyword,
                  frequency: row.count,
                  frequencyScope: `solo scene digests also containing ${keyword}`,
                })
              }
            />
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

/** Story-time theme prevalence, scene↔arc toggle. A plain query so the level switch refetches in place. */
export function StoryThemeDrift(): ReactElement {
  const [level, setLevel] = useState<ThemeLevel>("scene");
  // The read follows a deferred level, so the toggle answers at once and the settled months stay on screen until the other level lands.
  const readLevel = useDeferredValue(level);
  return (
    <QueryBoundary
      resetKeys={[readLevel]}
      fallback={<SkeletonRows count={SKELETON_ROW_COUNT} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={CORPUS_READ_LABELS.storyThemeDrift} onRetry={retry} />}
    >
      <StoryThemeDriftBody level={level} onLevelChange={setLevel} readLevel={readLevel} />
    </QueryBoundary>
  );
}

function StoryThemeDriftBody({
  level,
  readLevel,
  onLevelChange,
}: {
  readonly level: ThemeLevel;
  readonly readLevel: ThemeLevel;
  readonly onLevelChange: (next: ThemeLevel) => void;
}): ReactElement | null {
  const trpc = useTRPC();
  const { data: drift } = useSuspenseQuery(trpc.discovery.themeDrift.queryOptions({ level: readLevel }));

  if (drift.length === 0) {
    return null;
  }
  const months = localThemeDrift(drift, timeLib.calendarPosition);
  return (
    <Section kicker="Story-theme drift" level={2}>
      <Stack gap="block">
        <ParamToggle label="Level" onValueChange={(next): void => onLevelChange(next as ThemeLevel)} options={LEVEL_OPTIONS} value={level} />
        <CorpusComputedStamp rows={drift.flatMap((bucket) => bucket.themes)} />
        <Stack gap="row">
          {months.map(({ month, themes }) => (
            <Row align="center" wrap={true} gap="field" key={month.key}>
              <Text voice="kicker">{timeLib.formatMonthYear(month.start)}</Text>
              {themes.map((t) => (
                <Badge key={t.clusterIdx} size="sm">
                  {t.themeName ?? "Unnamed"} ({t.count})
                </Badge>
              ))}
            </Row>
          ))}
        </Stack>
      </Stack>
    </Section>
  );
}
