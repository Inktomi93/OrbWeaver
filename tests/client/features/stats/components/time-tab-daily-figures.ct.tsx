// @subject packages/client/src/features/stats/components/analytics-time-tab.tsx
// @subject packages/client/src/features/stats/lib/local-calendar-folds.ts
// @subject packages/ui/src/charts/histogram/histogram.tsx
// The Time tab draws each day's own figures: the input chart the day's input tokens, the output chart its output
// tokens, and the cost chart its cost. A day reads as an estimate, mark and word, exactly when its own figure was
// estimated, so one estimated day beside reported days leaves the reported days unmarked (D167).

import type { TokenProvenance } from "@orb/contracts/chat";
import { formatUsd } from "@orb/kit/strings";
import { MS_PER_DAY } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Locator } from "@playwright/test";
import {
  ANALYTICS_COST_COLUMN,
  ANALYTICS_COST_PER_DAY_NAME,
  ANALYTICS_DAY_COLUMN,
  ANALYTICS_INPUT_TOKENS_PER_DAY_NAME,
  ANALYTICS_TOKENS_COLUMN,
  ANALYTICS_TOKENS_PER_DAY_NAME,
} from "#client/features/stats/lib/analytics-names.ts";
import { ESTIMATE_MARK, ESTIMATE_WORD } from "#client/lib/estimate-mark.ts";
import type { ApproximateDatesStory } from "./_approximate-dates-stories.tsx";

const STORY = "tests/client/features/stats/components/_approximate-dates-stories/ApproximateDatesStory";
const SERVED = ["sessions.me", "settings.getUserSettings", "stats.freshness"] as const;
const DAYS_LATER = 3;
// Distinct figures for a reported day and a later day, small enough that no compact form rewrites them.
const REPORTED = { tokensIn: 44, tokensOut: 55, costUsd: 0.25 } as const;
const LATER = { tokensIn: 111, tokensOut: 222, costUsd: 0.5 } as const;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

for (const estimated of [true, false]) {
  test(`the Time tab draws each day's input, output and cost, ${estimated ? "marking only the estimated day" : "marking no day"}`, async ({ mount, page }) => {
    await using root = await createCorpusHarness(undefined, { startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    const recorded = await caller.stats.timeseries();
    const last = recorded.at(-1);
    if (last === undefined) {
      throw new Error("the corpus timeline is empty");
    }
    const provenance: TokenProvenance = estimated ? "estimated" : "measured";
    // The day after the corpus's last: reported counts and a reported cost, so every chart has a reported day to compare.
    const reported = {
      ...last,
      bucketStart: last.bucketStart + MS_PER_DAY,
      tokensIn: REPORTED.tokensIn,
      tokensInProvenance: "measured" as const,
      tokensOut: REPORTED.tokensOut,
      tokensOutProvenance: "measured" as const,
      costUsd: REPORTED.costUsd,
      estimatedCostUsd: 0,
    };
    const later = {
      ...last,
      bucketStart: last.bucketStart + DAYS_LATER * MS_PER_DAY,
      tokensIn: LATER.tokensIn,
      tokensInProvenance: provenance,
      tokensOut: LATER.tokensOut,
      tokensOutProvenance: provenance,
      costUsd: LATER.costUsd,
      // A mixed day: part of its cost was estimated, so the day as a whole reads as an estimate.
      estimatedCostUsd: estimated ? LATER.costUsd / 2 : 0,
    };
    // Every earlier day's counts and cost are reported, so a mark on any of them is the series-wide mark this case refuses.
    const measured = (tokens: number | null): TokenProvenance => (tokens === null ? "unrecorded" : "measured");
    const timeline = [
      ...recorded.map((bucket) => ({
        ...bucket,
        tokensInProvenance: measured(bucket.tokensIn),
        tokensOutProvenance: measured(bucket.tokensOut),
        estimatedCostUsd: bucket.costUsd === null ? null : 0,
      })),
      reported,
      later,
    ];
    await routeTrpc(page, {
      ...serveCorpusProcedures(caller, SERVED),
      "stats.timeseries": (input) =>
        timeline.filter(
          (bucket) => (input?.from === undefined || bucket.bucketStart >= input.from) && (input?.to === undefined || bucket.bucketStart <= input.to),
        ),
    });
    const component = await mount<typeof ApproximateDatesStory>(STORY, { view: "time" });

    const read = (figure: string): string => (estimated ? `${ESTIMATE_MARK}${figure} ${ESTIMATE_WORD}` : figure);
    const charts = [
      { name: ANALYTICS_INPUT_TOKENS_PER_DAY_NAME, column: ANALYTICS_TOKENS_COLUMN, reported: String(REPORTED.tokensIn), later: read(String(LATER.tokensIn)) },
      { name: ANALYTICS_TOKENS_PER_DAY_NAME, column: ANALYTICS_TOKENS_COLUMN, reported: String(REPORTED.tokensOut), later: read(String(LATER.tokensOut)) },
      { name: ANALYTICS_COST_PER_DAY_NAME, column: ANALYTICS_COST_COLUMN, reported: formatUsd(REPORTED.costUsd), later: read(formatUsd(LATER.costUsd)) },
    ];
    for (const chart of charts) {
      const table = component.getByRole("table", { name: chart.name, exact: true });
      await expect(table.getByRole("columnheader")).toHaveText([ANALYTICS_DAY_COLUMN, chart.column]);
      const days = table.getByRole("row").filter({ has: page.getByRole("rowheader") });
      const laterDay: Locator = days.last().getByRole("cell");
      await expect(laterDay).toHaveText(chart.later);
      // The reported day beside it stays unmarked, and no other day wears the later day's mark.
      await expect(days.nth(-2).getByRole("cell")).toHaveText(chart.reported);
      await expect(days.filter({ hasText: ESTIMATE_MARK })).toHaveCount(estimated ? 1 : 0);
    }
  });
}
