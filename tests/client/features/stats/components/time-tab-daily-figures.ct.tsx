// @subject packages/client/src/features/stats/components/analytics-time-tab.tsx
// @subject packages/client/src/features/stats/lib/local-calendar-folds.ts
// @subject packages/ui/src/charts/histogram/histogram.tsx
// The Time tab draws each day's own figures from the server's timeline: the input chart the day's input tokens, the
// output chart its output tokens, and the cost chart its cost. A day reads as an estimate, mark and word, exactly when
// its own cost was estimated, so one estimated day beside a reported day leaves the reported day unmarked (D167). The
// replies are real turns on metered routes; only the providers' bytes are scripted.

import { formatUsd } from "@orb/kit/strings";
import { MS_PER_DAY } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { meteredRoom } from "@orb/testkit/node/composed";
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
const SERVED = ["sessions.me", "settings.getUserSettings", "stats.freshness", "stats.timeseries"] as const;
const DAYS_LATER = 2;
// Small distinct counts, so no compact form rewrites them, and whole dollars on the reported route.
const FIRST = { promptTokens: 10, completionTokens: 20, costUsd: 1 } as const;
const LATER = { promptTokens: 11, completionTokens: 22, costUsd: 2 } as const;
// What the estimated route charges the later call, at one cent per input token and two per output token: 11 x 0.01 + 22 x 0.02.
const LATER_ESTIMATED_USD = 0.55;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

// The Time tab sits under the page's one h1, so its sections are h2: an h3 straight under the h1 skips a level.
test("the Time tab's sections head the outline one level below the page title", async ({ mount, page }) => {
  await using room = await meteredRoom();
  await room.reply("reported", FIRST);
  await routeTrpc(page, serveCorpusProcedures(room.caller, SERVED));
  const component = await mount<typeof ApproximateDatesStory>(STORY, { view: "time" });

  await expect(component.getByRole("heading", { level: 2 }).first()).toBeVisible();
  await expect(component.getByRole("heading", { level: 3 })).toHaveCount(0);
});

for (const estimated of [true, false]) {
  test(`the Time tab draws each day's input, output and cost, ${estimated ? "marking only the estimated day" : "marking no day"}`, async ({ mount, page }) => {
    await using room = await meteredRoom();
    await room.reply("reported", FIRST);
    room.clock.advance(DAYS_LATER * MS_PER_DAY);
    await (estimated ? room.reply("estimated", { promptTokens: LATER.promptTokens, completionTokens: LATER.completionTokens }) : room.reply("reported", LATER));
    await routeTrpc(page, serveCorpusProcedures(room.caller, SERVED));
    const component = await mount<typeof ApproximateDatesStory>(STORY, { view: "time" });

    const laterCost = estimated ? `${ESTIMATE_MARK}${formatUsd(LATER_ESTIMATED_USD)} ${ESTIMATE_WORD}` : formatUsd(LATER.costUsd);
    const charts = [
      { name: ANALYTICS_INPUT_TOKENS_PER_DAY_NAME, column: ANALYTICS_TOKENS_COLUMN, days: [String(FIRST.promptTokens), String(LATER.promptTokens)] },
      { name: ANALYTICS_TOKENS_PER_DAY_NAME, column: ANALYTICS_TOKENS_COLUMN, days: [String(FIRST.completionTokens), String(LATER.completionTokens)] },
      { name: ANALYTICS_COST_PER_DAY_NAME, column: ANALYTICS_COST_COLUMN, days: [formatUsd(FIRST.costUsd), laterCost] },
    ];
    for (const chart of charts) {
      const table = component.getByRole("table", { name: chart.name, exact: true });
      await expect(table.getByRole("columnheader")).toHaveText([ANALYTICS_DAY_COLUMN, chart.column]);
      // The day between them recorded nothing: a gap on the chart and no row here.
      await expect(
        table
          .getByRole("row")
          .filter({ has: page.getByRole("rowheader") })
          .getByRole("cell"),
      ).toHaveText(chart.days);
    }
  });
}
