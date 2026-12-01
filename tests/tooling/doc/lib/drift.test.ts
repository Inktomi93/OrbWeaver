// The drift nag as a pure rule: each line fires on a planted fact and stays silent on the consistent
// control, and the `Closes:` trailer reader.

import { expect, test } from "@orb/testkit/tooling";
import type { DriftFacts, PlanState, WorkItem } from "../../../../tooling/src/doc/index.ts";
import {
  CHALLENGE_RUBRIC,
  closesTrailer,
  driftByKind,
  driftLines,
  driftSummaryLines,
  landingMessage,
  landsDeletion,
  planWakeConditions,
  wakeConditions,
} from "../../../../tooling/src/doc/index.ts";

function item(overrides: Partial<WorkItem>): WorkItem {
  return {
    id: 1,
    path: "docs/work/0001-a.md",
    title: "A",
    kind: "work",
    state: "open",
    updated: "2026-09-23",
    priority: null,
    challenge: "C",
    scores: "1,0,1,1,0",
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

function facts(overrides: Partial<DriftFacts>): DriftFacts {
  return {
    items: [],
    plans: [],
    worktreeBranches: [],
    unmergedBranches: [],
    closedOnMain: [],
    templateItems: [],
    wokenItems: new Set(),
    wokenPlans: new Set(),
    ...overrides,
  };
}

function plan(overrides: Partial<PlanState>): PlanState {
  return { path: "docs/plans/p/design.md", slug: "p", status: "active", blocked: null, rank: 1, ...overrides };
}

test("a consistent tree prints nothing", () => {
  const consistent = facts({
    items: [
      item({ id: 1, state: "doing", lane: "wt/agent-cb-x" }),
      item({ id: 2, state: "blocked", blocked: "on 1" }),
      item({ id: 3, state: "done", evidence: "abc" }),
    ],
    worktreeBranches: ["wt/agent-cb-x"],
    closedOnMain: [{ sha: "abc", ids: [3] }],
  });
  expect(driftLines(consistent)).toEqual([]);
});

test("a doing item is live only when its lane names a worktree or unmerged branch EXACTLY; a substring is stale", () => {
  const stale = facts({ items: [item({ id: 1, state: "doing", lane: "cb-x" })], unmergedBranches: ["wt/cb-x-docs", "other/cb-x"] });
  expect(driftLines(stale)).toEqual(["1 is doing under lane cb-x with no live worktree and no unmerged branch — pnpm doc set 1 open"]);
  expect(driftLines({ ...stale, unmergedBranches: ["cb-x"] })).toEqual([]);
  expect(driftLines({ ...stale, worktreeBranches: ["cb-x"] })).toEqual([]);
});

test("a main commit whose Closes trailer names an item still on the tree is reported once; a landed (deleted) item is silent", () => {
  const unlanded = facts({
    items: [item({ id: 1 }), item({ id: 2, state: "done", evidence: "def" })],
    closedOnMain: [
      { sha: "def", ids: [1, 2, 3] },
      { sha: "abc", ids: [1] },
    ],
  });
  expect(driftLines(unlanded)).toEqual([
    "main commit def closes 1 but the item is still on the tree (landing is manual: no hook lands a merge) — pnpm doc land 1 --evidence def",
  ]);
});

test("an active plan with no open item is named for deletion; a plan with open work, or a parked one, is not", () => {
  const finished = facts({ plans: [plan({})], items: [item({ id: 1, plan: "p", state: "done", evidence: "abc" })] });
  expect(driftLines(finished)).toEqual(["plan p has no open items — move what it taught into an ADR or law, then pnpm doc remove docs/plans/p/design.md"]);
  expect(driftLines({ ...finished, items: [item({ id: 1, plan: "p" })] })).toEqual([]);
  expect(driftLines({ ...finished, plans: [plan({ status: "parked", blocked: "owner" })] })).toEqual([]);
});

test("a parked plan with a met wake condition names the unpark command", () => {
  const parked = plan({ status: "parked", blocked: "wake path x" });
  expect([...planWakeConditions([parked, plan({ slug: "q", blocked: "wake path y" })])]).toEqual([["p", { kind: "wake", presence: "path", path: "x" }]]);
  const woken = facts({ plans: [parked], wokenPlans: new Set(["p"]) });
  expect(driftLines(woken)).toEqual(["plan p has a met wake condition (wake path x) — pnpm doc status active docs/plans/p/design.md"]);
  expect(driftLines({ ...woken, wokenPlans: new Set() })).toEqual([]);
});

test("a blocked-on item whose blocker is done, and a met wake condition, each name the reopen command", () => {
  const blocked = facts({ items: [item({ id: 1, state: "done", evidence: "abc" }), item({ id: 2, state: "blocked", blocked: "on 1" })] });
  expect(driftLines(blocked)).toEqual(["2 is blocked on 1, which is done — pnpm doc set 2 open"]);
  const woken = facts({ items: [item({ id: 3, state: "blocked", blocked: "wake path x" })], wokenItems: new Set([3]) });
  expect(driftLines(woken)).toEqual(["3 has a met wake condition (wake path x) — pnpm doc set 3 open"]);
  expect(driftLines({ ...woken, wokenItems: new Set() })).toEqual([]);
});

test("an item holding template text is named once with the sections it still owes and the edit command", () => {
  const template = facts({
    items: [item({ id: 4 })],
    templateItems: [
      { id: 4, flags: ["what", "done"] },
      { id: 9, flags: ["what", "why", "done"] },
    ],
  });
  expect(driftLines(template)).toEqual([
    "4 holds template text in --what, --done — pnpm doc edit 4 --what <text> --done <text>",
    "9 holds template text in --what, --why, --done — pnpm doc edit 9 --what <text> --why <text> --done <text>",
  ]);
});

test("an open, doing or blocked item with no rank is named with the command that ranks it; a ranked or done item is silent", () => {
  const unranked = facts({
    items: [
      item({ id: 1, challenge: null }),
      item({ id: 2, challenge: null, state: "doing", lane: "wt/agent-cb-x" }),
      item({ id: 3, challenge: null, state: "blocked", blocked: "owner" }),
      item({ id: 4, challenge: null, state: "done", evidence: "abc" }),
      item({ id: 5 }),
    ],
    worktreeBranches: ["wt/agent-cb-x"],
    closedOnMain: [{ sha: "abc", ids: [4] }],
  });
  expect(driftLines(unranked)).toEqual(
    [1, 2, 3].map((id) => `${String(id)} has no challenge rank — rate it by ${CHALLENGE_RUBRIC}, then pnpm doc set ${String(id)} --challenge <rank>`),
  );
});

test("wake conditions are collected from blocked items only, and the Closes trailer parses ids", () => {
  const items = [item({ id: 3, state: "blocked", blocked: "wake path x" }), item({ id: 4, state: "open", blocked: "wake gone y" })];
  expect([...wakeConditions(items)]).toEqual([[3, { kind: "wake", presence: "path", path: "x" }]]);
  expect(closesTrailer("fix(x): y\n\nCloses: 12, 14\nCo-Authored-By: a <a@b.c>\n")).toEqual([12, 14]);
  expect(closesTrailer("fix(x): y\n")).toEqual([]);
  expect(closesTrailer("Closes: twelve, 0, 7\n")).toEqual([7]);
});

test("a deletion lands only under the header land --commit writes or a Closes: trailer naming the id", () => {
  const records = [
    { id: 4, title: "Four", evidence: null, what: "w" },
    { id: 9, title: "Nine", evidence: "abc1234", what: "w" },
  ];
  const fromTool = landsDeletion(landingMessage(records, "Co-Authored-By: x <x@y.z>"));
  expect([fromTool(4), fromTool(9), fromTool(11)]).toEqual([true, true, true]);
  const trailer = landsDeletion("feat(x): ship it\n\nCloses: 4, 9\n");
  expect([trailer(4), trailer(9), trailer(11)]).toEqual([true, true, false]);
  const fold = landsDeletion("chore(work): fold duplicates\n\nNothing closes here.\n");
  expect([fold(4), fold(9)]).toEqual([false, false]);
});

test("the summary names every drift kind with its count of lines, a clean kind at zero, and the total", () => {
  const mixed = facts({
    items: [item({ id: 1, state: "doing", lane: "gone" }), item({ id: 2, state: "doing", lane: "gone-too" }), item({ id: 3, challenge: null })],
    templateItems: [{ id: 3, flags: ["what"] }],
  });
  expect(driftSummaryLines(mixed)).toEqual([
    "stale-doing 2",
    "unlanded 0",
    "blocker-done 0",
    "woken 0",
    "finished-plans 0",
    "woken-plans 0",
    "template-text 1",
    "unranked 1",
    "unscored 0",
    "drift — 4 line(s)",
  ]);
  expect(driftByKind(mixed).flatMap(({ lines }) => lines)).toEqual(driftLines(mixed));
  expect(driftSummaryLines(facts({}))).toContain("drift — 0 line(s)");
});
