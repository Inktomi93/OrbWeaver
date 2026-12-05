// @subject packages/client/src/features/stats/components/analytics-time-tab.tsx
// @subject packages/client/src/features/stats/lib/local-calendar-folds.ts
// The Time tab draws each day's own figures: the input chart the day's input tokens, the output chart its output
// tokens, and the cost chart its cost, marked as an estimate exactly when some day's cost was estimated.

import type { TokenProvenance } from "@orb/contracts/chat";
import { formatUsd } from "@orb/kit/strings";
import { MS_PER_DAY } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Locator } from "@playwright/test";
import { APPROX_DATES_MARK } from "#client/features/stats/lib/analytics-copy.ts";
import { ANALYTICS_COST_PER_DAY_NAME, ANALYTICS_INPUT_TOKENS_PER_DAY_NAME, ANALYTICS_TOKENS_PER_DAY_NAME } from "#client/features/stats/lib/analytics-names.ts";
import type { ApproximateDatesStory } from "./_approximate-dates-stories.tsx";

const STORY = "tests/client/features/stats/components/_approximate-dates-stories/ApproximateDatesStory";
const SERVED = ["sessions.me", "settings.getUserSettings", "stats.freshness"] as const;
const DAYS_LATER = 3;
// Distinct figures for the later day, small enough that no compact form rewrites them.
const LATER = { tokensIn: 111, tokensOut: 222, costUsd: 0.5 } as const;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

for (const estimated of [true, false]) {
  test(`the Time tab draws each day's input, output and cost, ${estimated ? "marking" : "not marking"} the cost as estimated`, async ({ mount, page }) => {
    await using root = await createCorpusHarness(undefined, { startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    const recorded = await caller.stats.timeseries();
    const last = recorded.at(-1);
    if (last === undefined) {
      throw new Error("the corpus timeline is empty");
    }
    const later = {
      ...last,
      bucketStart: last.bucketStart + DAYS_LATER * MS_PER_DAY,
      tokensIn: LATER.tokensIn,
      tokensInProvenance: "measured" as const,
      tokensOut: LATER.tokensOut,
      tokensOutProvenance: "measured" as const,
      costUsd: LATER.costUsd,
      estimatedCostUsd: estimated ? LATER.costUsd : 0,
    };
    // Every earlier day's counts and cost are measured, so the later day alone decides the cost chart's mark and no token
    // chart wears one.
    const measured = (tokens: number | null): TokenProvenance => (tokens === null ? "unrecorded" : "measured");
    const timeline = [
      ...recorded.map((bucket) => ({
        ...bucket,
        tokensInProvenance: measured(bucket.tokensIn),
        tokensOutProvenance: measured(bucket.tokensOut),
        estimatedCostUsd: bucket.costUsd === null ? null : 0,
      })),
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

    const laterDay = (chart: string): Locator => component.getByRole("table", { name: chart, exact: true }).getByRole("row").last().getByRole("cell");
    await expect(laterDay(ANALYTICS_INPUT_TOKENS_PER_DAY_NAME)).toHaveText(String(LATER.tokensIn));
    await expect(laterDay(ANALYTICS_TOKENS_PER_DAY_NAME)).toHaveText(String(LATER.tokensOut));
    await expect(laterDay(ANALYTICS_COST_PER_DAY_NAME)).toHaveText(`${estimated ? APPROX_DATES_MARK : ""}${formatUsd(LATER.costUsd)}`);
  });
}
