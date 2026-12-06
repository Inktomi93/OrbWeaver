// The Analytics CONTEXT "Time" tab — when activity happens, on the VIEWER's calendar. One read, the
// `timeseries` quarter-hour timeline, folded through the time seam into local days (the reply and token
// histograms, the rhythm trio), weekdays (the bar-list) and weekday × hour (the <Heatmap>).
//
// SCOPE HONESTY (side-eye rail-analytics 2026-08-19 P1b). The timeline is owner grain — no character axis —
// so this tab cannot narrow to the leaderboard-drilled character whose face the CONTEXT band shows. The tab
// says so rather than passing library numbers off as that character's.

import { formatUsd } from "@orb/kit/strings";
import { BarList } from "@orb/ui/bar-list";
import { Heatmap } from "@orb/ui/heatmap";
import { Histogram } from "@orb/ui/histogram";
import { Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { testId, timeLib } from "#lib";
import { ANALYTICS_COST_PER_DAY_NOTE, ANALYTICS_TOKENS_PER_DAY_NOTE, APPROX_DATES_NOTE } from "../lib/analytics-copy.ts";
import {
  ANALYTICS_COST_COLUMN,
  ANALYTICS_COST_PER_DAY_NAME,
  ANALYTICS_DAY_COLUMN,
  ANALYTICS_INPUT_TOKENS_PER_DAY_NAME,
  ANALYTICS_REPLIES_COLUMN,
  ANALYTICS_TOKENS_COLUMN,
  ANALYTICS_TOKENS_PER_DAY_NAME,
  ANALYTICS_TURNS_PER_DAY_NAME,
} from "../lib/analytics-names.ts";
import {
  activityHeatmapMatrix,
  dailyCostBuckets,
  dailyTokenBuckets,
  dailyTurnBuckets,
  formatCompact,
  formatPeak,
  recordsAnyBucket,
  UNRECORDED_NOTE,
  weekdayBarItems,
} from "../lib/analytics-view-model.ts";
import { localTimeline, rhythmOf } from "../lib/local-calendar-folds.ts";
import { LibraryScopeNotice } from "./library-scope-notice.tsx";
import { RhythmFigures } from "./rhythm-figures.tsx";

export function AnalyticsTimeTab(): ReactElement {
  return (
    // ContextBracket owns the stable viewport; the reservation measures content without trapping scroll chaining.
    <ContextTabBody>
      <Stack className="relative" minHeight="shrinks" data-testid={testId("analyticsTimeTab")}>
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={3} shape="datum" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="activity" onRetry={retry} />}
          reserveKey="analytics.time"
        >
          <TimeBody />
        </QueryBoundary>
      </Stack>
    </ContextTabBody>
  );
}

function TimeBody(): ReactElement {
  const trpc = useTRPC();
  const { data: buckets } = useSuspenseQuery(trpc.stats.timeseries.queryOptions());
  const timeline = localTimeline(buckets, timeLib.calendarPosition);
  // Every daily chart draws over the one calendar, so a day lines up across them and a missing day stays a gap.
  const inputBuckets = dailyTokenBuckets(timeline.calendar, "in", timeLib);
  const tokenBuckets = dailyTokenBuckets(timeline.calendar, "out", timeLib);
  const costBuckets = dailyCostBuckets(timeline.calendar, timeLib);

  return (
    <Stack gap="section">
      <LibraryScopeNotice reason="Activity over time is rolled up across every character, with no per-character breakdown to narrow to." />
      {timeline.approx ? (
        <Text voice="gloss" role="note">
          {APPROX_DATES_NOTE}
        </Text>
      ) : null}

      {/* `formatCompact` on the value axis, like every figure beside it: the token histogram used to print
          raw digits while the stat rows printed "1.2M" — one surface, two number vocabularies (P2f). */}
      <Section level={2} heading="Daily replies">
        <Histogram
          buckets={dailyTurnBuckets(timeline.calendar, timeLib)}
          columns={{ bucket: ANALYTICS_DAY_COLUMN, value: ANALYTICS_REPLIES_COLUMN }}
          countFormatter={formatCompact}
          label={ANALYTICS_TURNS_PER_DAY_NAME}
        />
      </Section>

      <Section level={2} heading="Daily tokens">
        {recordsAnyBucket(inputBuckets) ? (
          <Histogram
            buckets={inputBuckets}
            columns={{ bucket: ANALYTICS_DAY_COLUMN, value: ANALYTICS_TOKENS_COLUMN }}
            countFormatter={formatCompact}
            label={ANALYTICS_INPUT_TOKENS_PER_DAY_NAME}
          />
        ) : (
          <MutedLine>No input token accounting recorded in this period.</MutedLine>
        )}
        {recordsAnyBucket(tokenBuckets) ? (
          <Histogram
            buckets={tokenBuckets}
            columns={{ bucket: ANALYTICS_DAY_COLUMN, value: ANALYTICS_TOKENS_COLUMN }}
            countFormatter={formatCompact}
            label={ANALYTICS_TOKENS_PER_DAY_NAME}
          />
        ) : (
          <MutedLine>No output token accounting recorded in this period.</MutedLine>
        )}
        <Text voice="gloss">
          {ANALYTICS_TOKENS_PER_DAY_NOTE} {UNRECORDED_NOTE}
        </Text>
      </Section>

      <Section level={2} heading="Daily cost">
        {recordsAnyBucket(costBuckets) ? (
          <>
            <Histogram
              buckets={costBuckets}
              columns={{ bucket: ANALYTICS_DAY_COLUMN, value: ANALYTICS_COST_COLUMN }}
              countFormatter={formatUsd}
              label={ANALYTICS_COST_PER_DAY_NAME}
            />
            <Text voice="gloss">{ANALYTICS_COST_PER_DAY_NOTE}</Text>
          </>
        ) : (
          <MutedLine>No cost recorded in this period.</MutedLine>
        )}
      </Section>

      <RhythmFigures rhythm={rhythmOf(timeline.days)} />

      <Section level={2} heading="By weekday">
        <BarList items={weekdayBarItems(timeline.weekdayActivity)} label="Messages by weekday" valueFormatter={formatCompact} />
      </Section>

      <Section level={2} heading="By weekday and hour">
        {timeline.peak === null ? null : (
          <Text voice="gloss">
            Peak: {formatPeak(timeline.peak)} ({formatCompact(timeline.peak.count)})
          </Text>
        )}
        <Heatmap countFormatter={formatCompact} label="Messages by weekday and hour" matrix={activityHeatmapMatrix(timeline.weekHourTurns)} />
      </Section>
    </Stack>
  );
}
