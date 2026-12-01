// The stats counts as a pure function: every column and group counted from planted items, ages from the first-add
// day, landings from the landing days of ids the tree no longer holds, and the window's empty days named.

import { expect, test } from "@orb/testkit/tooling";
import type { ItemHistory, PlanState, WorkItem } from "../../../../tooling/src/doc/index.ts";
import { computeStats, statsLines } from "../../../../tooling/src/doc/index.ts";

function item(id: number, overrides: Partial<WorkItem>): WorkItem {
  return {
    id,
    path: `docs/work/${String(id).padStart(4, "0")}-x.md`,
    title: `Item ${String(id)}`,
    kind: "work",
    state: "open",
    updated: "2026-09-23",
    priority: null,
    challenge: "C",
    scores: null,
    override: null,
    area: null,
    lane: null,
    blocked: null,
    plan: null,
    evidence: null,
    reviewed: null,
    ...overrides,
  };
}

function plan(slug: string, rank: number, status = "active"): PlanState {
  return { path: `docs/plans/${slug}/design.md`, slug, status, blocked: null, rank };
}

const TODAY = "2026-09-20";
const ITEMS = [
  item(1, { priority: "P1", plan: "beta", challenge: "B" }),
  item(2, { priority: "P1", plan: "alpha", challenge: null }),
  item(3, { priority: "P2", plan: "alpha", challenge: "S" }),
  item(4, { state: "doing", lane: "wt/x", priority: "P2", plan: "alpha" }),
  item(5, { state: "blocked", blocked: "owner" }),
  item(6, { priority: "P1" }),
];
const HISTORY: ItemHistory = {
  added: new Map([
    [1, "2026-09-10"],
    [2, "2026-09-01"],
    [3, "2026-09-15"],
    [4, "2026-09-18"],
    [6, "2026-09-05"],
  ]),
  // 90 and 91 are landed (no file on the tree). 1 holds a landing mark on a day inside the window (a `Closes:` trailer
  // on the commit that retitled it) and lives on, so only the live-id filter keeps it out of the count.
  landed: new Map([
    [1, "2026-09-18"],
    [90, "2026-09-19"],
    [91, "2026-09-19"],
    [92, "2026-09-01"],
  ]),
};
const PLANS = [plan("beta", 1), plan("alpha", 2), plan("parked-one", 3, "parked")];

test("items count by status and priority, plan in work order, challenge, lane, and the unranked", () => {
  const stats = computeStats({ items: ITEMS, plans: PLANS, history: HISTORY, today: TODAY, days: 3 });
  // The columns are P0, P1, P2, P3, then triage.
  const row = (status: string): readonly number[] =>
    stats.statusByPriority.find((entry) => entry.status === status)?.byPriority.map(({ count }) => count) ?? [];
  expect(stats.statusByPriority[0]?.byPriority.map(({ key }) => key)).toEqual(["P0", "P1", "P2", "P3", "triage"]);
  expect(stats.live).toBe(6);
  expect(row("open")).toEqual([0, 3, 1, 0, 0]);
  expect(row("doing")).toEqual([0, 0, 1, 0, 0]);
  expect(row("blocked")).toEqual([0, 0, 0, 0, 1]);
  expect(stats.byPlan).toEqual([
    { key: "beta", count: 1 },
    { key: "alpha", count: 3 },
    { key: "none", count: 2 },
  ]);
  expect(stats.byChallenge.filter(({ count }) => count > 0)).toEqual([
    { key: "C", count: 3 },
    { key: "B", count: 1 },
    { key: "S", count: 1 },
  ]);
  expect(stats.byLane).toEqual([{ key: "wt/x", count: 1 }]);
  expect(stats.unranked).toBe(1);
});

test("the oldest open P1 and P2 items come oldest first from the day they were first added, and an uncommitted item is the newest", () => {
  const stats = computeStats({ items: [...ITEMS, item(7, { priority: "P1" })], plans: PLANS, history: HISTORY, today: TODAY, days: 3 });
  const names = (priority: string): readonly number[] => stats.oldestOpen.find((entry) => entry.priority === priority)?.items.map(({ id }) => id) ?? [];
  expect(names("P1")).toEqual([2, 6, 1]);
  expect(names("P2")).toEqual([3]);
  expect(stats.oldestOpen[0]?.items[0]).toMatchObject({ id: 2, added: "2026-09-01", days: 19 });
  expect(stats.age.oldest).toMatchObject({ id: 2, days: 19 });
  // 19, 15, 10, 5, 2 days: the median of the five dated items.
  expect(stats.age.medianDays).toBe(10);
});

test("landings count the days of ids the tree no longer holds, name every day of the window, and skip an id the tree still holds", () => {
  const stats = computeStats({ items: ITEMS, plans: PLANS, history: HISTORY, today: TODAY, days: 3 });
  expect(stats.landings).toEqual({
    days: 3,
    total: 2,
    perDay: [
      { date: "2026-09-18", count: 0 },
      { date: "2026-09-19", count: 2 },
      { date: "2026-09-20", count: 0 },
    ],
  });
});

test("the lines print the table, every group, the oldest items and each day of the window", () => {
  const lines = statsLines(computeStats({ items: ITEMS, plans: PLANS, history: HISTORY, today: TODAY, days: 3 }));
  expect(lines).toContain("live items 6");
  expect(lines).toContain("unranked 1");
  expect(lines).toContain("  0002 (19d, added 2026-09-01) Item 2");
  expect(lines).toContain("landings, last 3 days: 2");
  expect(lines).toContain("  2026-09-19 2");
  expect(
    lines
      .find((line) => line.startsWith("  open"))
      ?.trim()
      .replaceAll(/\s+/gu, " "),
  ).toBe("open 0 3 1 0 0 4");
});
