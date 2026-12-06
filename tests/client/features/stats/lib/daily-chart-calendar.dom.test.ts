// @subject packages/client/src/features/stats/lib/local-calendar-folds.ts
// @subject packages/client/src/features/stats/lib/analytics-view-model.ts
// The Time tab's daily charts draw over one calendar: every day from the first recorded day to the last, a day no
// bucket fell on standing as a gap in every chart, through a daylight-saving change on the viewer's calendar. A day
// reads as an estimate only when its own figure was estimated (D167).

import type { ActivityBucket } from "@orb/contracts/stats";
import { formatUsd } from "@orb/kit/strings";
import { createTimeLib, MS_PER_HOUR, wallClockToMs } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { dailyCostBuckets, dailyTokenBuckets, dailyTurnBuckets } from "#client/features/stats/lib/analytics-view-model.ts";
import { localTimeline } from "#client/features/stats/lib/local-calendar-folds.ts";
import { ESTIMATE_MARK, ESTIMATE_WORD } from "#client/lib/estimate-mark.ts";

const ZONE = "America/New_York";
// New York leaves daylight time on 1 November 2026, so the gap below spans a 25-hour day.
const timeLib = createTimeLib({ locale: "en-US", timeZone: ZONE, now: () => 0 });

function afternoonOf(month: number, day: number): number {
  const at = wallClockToMs({ year: 2026, month, day, hour: 14, minute: 0, second: 0 }, ZONE);
  if (at === null) {
    throw new Error("the fixture's wall clock is not a real instant");
  }
  return at;
}

type DayBucket = Pick<
  ActivityBucket,
  | "bucketStart"
  | "chatsCreated"
  | "userTurns"
  | "assistantTurns"
  | "tokensIn"
  | "tokensInProvenance"
  | "tokensOut"
  | "tokensOutProvenance"
  | "costUsd"
  | "estimatedCostUsd"
  | "messageDatesApprox"
>;

const REPORTED: DayBucket = {
  bucketStart: afternoonOf(10, 30),
  chatsCreated: 0,
  userTurns: 2,
  assistantTurns: 2,
  tokensIn: 40,
  tokensInProvenance: "measured",
  tokensOut: 50,
  tokensOutProvenance: "measured",
  costUsd: 0.25,
  estimatedCostUsd: 0,
  messageDatesApprox: false,
};
const ESTIMATED: DayBucket = {
  ...REPORTED,
  bucketStart: afternoonOf(11, 3),
  tokensIn: 60,
  tokensInProvenance: "estimated",
  tokensOut: 70,
  tokensOutProvenance: "estimated",
  costUsd: 0.5,
  // A mixed day: only part of its cost was estimated.
  estimatedCostUsd: 0.1,
};

test("the daily charts share one calendar across a gap and a daylight-saving change, drawing the missing days as gaps", () => {
  const timeline = localTimeline([REPORTED, ESTIMATED], timeLib.calendarPosition);
  expect(timeline.calendar.map((day) => day.day)).toEqual(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  // The recorded days alone stay the rhythm's input.
  expect(timeline.days.map((day) => day.day)).toEqual(["2026-10-30", "2026-11-03"]);
  const charts = [
    dailyTurnBuckets(timeline.calendar, timeLib),
    dailyTokenBuckets(timeline.calendar, "in", timeLib),
    dailyTokenBuckets(timeline.calendar, "out", timeLib),
    dailyCostBuckets(timeline.calendar, timeLib),
  ];
  const [axis] = charts.map((buckets) => buckets.map((bucket) => bucket.label));
  expect(axis).toHaveLength(5);
  for (const buckets of charts) {
    expect(buckets.map((bucket) => bucket.label)).toEqual(axis);
    expect(buckets.map((bucket) => bucket.count === null)).toEqual([false, true, true, true, false]);
  }
});

test("a local day holding several UTC buckets keeps every bucket's turns, tokens and cost, and the estimate wins its provenance", () => {
  const quarterHour = MS_PER_HOUR / 4;
  const later: DayBucket = {
    ...ESTIMATED,
    bucketStart: REPORTED.bucketStart + quarterHour,
    userTurns: 1,
    assistantTurns: 1,
    tokensIn: 10,
    tokensInProvenance: "measured",
    tokensOut: 20,
    tokensOutProvenance: "estimated",
    costUsd: 0.5,
    estimatedCostUsd: 0.1,
    messageDatesApprox: true,
  };
  // A bucket that recorded no usage adds nothing, and does not erase what its neighbours recorded.
  const quiet: DayBucket = {
    ...REPORTED,
    bucketStart: REPORTED.bucketStart + 2 * quarterHour,
    userTurns: 0,
    assistantTurns: 0,
    tokensIn: null,
    tokensInProvenance: "unrecorded",
    tokensOut: null,
    tokensOutProvenance: "unrecorded",
    costUsd: null,
    estimatedCostUsd: null,
  };
  const { days } = localTimeline([REPORTED, later, quiet], timeLib.calendarPosition);
  expect(days).toHaveLength(1);
  expect(days[0]).toMatchObject({
    day: "2026-10-30",
    start: REPORTED.bucketStart,
    assistantTurns: 3,
    tokensIn: 50,
    tokensInProvenance: "measured",
    tokensOut: 70,
    tokensOutProvenance: "estimated",
    costUsd: 0.75,
    estimatedCostUsd: 0.1,
    activity: 6,
    approx: true,
  });
  // The control: a day none of whose buckets holds an approximate date reads exact, whatever else it folds.
  expect(localTimeline([REPORTED, quiet], timeLib.calendarPosition).days[0]).toMatchObject({ costUsd: 0.25, approx: false });
});

test("only the day whose own figure was estimated reads as an estimate, and the reported day beside it reads plain", () => {
  const { calendar } = localTimeline([REPORTED, ESTIMATED], timeLib.calendarPosition);
  const estimate = (figure: string): string => `${ESTIMATE_MARK}${figure} ${ESTIMATE_WORD}`;
  const readings = (buckets: readonly { readonly count: number | null; readonly valueLabel?: string }[]): (string | undefined)[] =>
    buckets.flatMap((bucket) => (bucket.count === null ? [] : [bucket.valueLabel]));
  expect(readings(dailyTokenBuckets(calendar, "in", timeLib))).toEqual(["40", estimate("60")]);
  expect(readings(dailyTokenBuckets(calendar, "out", timeLib))).toEqual(["50", estimate("70")]);
  expect(readings(dailyCostBuckets(calendar, timeLib))).toEqual([formatUsd(0.25), estimate(formatUsd(0.5))]);
});
