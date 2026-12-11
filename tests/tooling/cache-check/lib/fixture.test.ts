import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import type { CacheCase, CasePlan, ProbeStep } from "@orb/tooling/cache-check";
import { CACHE_CASES, CASE_PLANS, ROOM_KINDS, ROOMS, roomRuns, routeTurnRequests } from "@orb/tooling/cache-check";
import { isTurnStep, judgedReplies, plannedReplies } from "../../../../tooling/src/cache-check/contract/plan.ts";

// How many judged calls a step contributes: the same reading ops/drive.ts applies to the replies a turn returns.
function measuredCalls(step: ProbeStep): number {
  return isTurnStep(step) ? judgedReplies(step.measure, plannedReplies(step)) : 0;
}

test.each([
  ["none", 3, 0],
  ["last", 3, 1],
  ["last", 0, 0],
  ["all", 3, 3],
] as const)("measure %s over %i replies judges %i", (measure, replies, judgedCount) => {
  expect(judgedReplies(measure, replies)).toBe(judgedCount);
});

const judged = (plan: CasePlan): number => plan.steps.reduce((sum, step) => sum + measuredCalls(step), 0);

test.each(CACHE_CASES)("the %s plan puts at least two calls in its judged sequence", (name) => {
  expect(judged(CASE_PLANS[name])).toBeGreaterThanOrEqual(2);
});

test("every room writes its prefix with a committed line and a generate; only the per-speaker opening is judged", () => {
  for (const room of ROOM_KINDS) {
    expect(ROOMS[room].prefixSteps.map((step) => step.kind)).toEqual(["commit", "generate"]);
  }
  const judgedOpenings = ROOM_KINDS.filter((room) => ROOMS[room].prefixSteps.some((step) => measuredCalls(step) > 0));
  expect(judgedOpenings).toEqual(["per-speaker"]);
});

test("the selected cases run once each, grouped one chat per room, with the deep note last in its room", () => {
  const runs = roomRuns(CACHE_CASES);
  const ran: CacheCase[] = runs.flatMap((r) => [...r.cases]);
  expect(ran.toSorted((a, b) => a.localeCompare(b))).toEqual(CACHE_CASES.toSorted((a, b) => a.localeCompare(b)));
  expect(runs.map((r) => r.room)).toEqual(["solo", "per-speaker", "narrator"]);
  const solo = runs.find((r) => r.room === "solo")?.cases ?? [];
  expect(solo.at(-1)).toBe("deep-note");
  expect(roomRuns(["deep-note", "solo"])).toEqual([{ room: "solo", cases: ["solo", "deep-note"] }]);
  expect(roomRuns(["narrator"])).toEqual([{ room: "narrator", cases: ["narrator"] }]);
});

test("the group plan judges two rounds after the judged opening, so two judged pairs cross a round boundary", () => {
  const steps = CASE_PLANS.group.steps;
  expect(steps).toHaveLength(2);
  expect(nonEmpty(steps).every((step) => step.kind === "send" && step.measure === "all" && step.speakers === 2)).toBe(true);
});

test("the deep-note plan sets its note before any judged turn", () => {
  const steps = CASE_PLANS["deep-note"].steps;
  const note = steps.findIndex((step) => step.kind === "note");
  const firstJudged = steps.findIndex((step) => measuredCalls(step) > 0);
  expect(note).toBeGreaterThan(-1);
  expect(note).toBeLessThan(firstJudged);
});

test("every note case removes its note after its judged sends, so the next case meets none", () => {
  const noteCases = CACHE_CASES.filter((name) => name.startsWith("note-"));
  expect(noteCases).toHaveLength(9);
  for (const name of noteCases) {
    const kinds = CASE_PLANS[name].steps.map((step) => step.kind);
    expect(kinds.at(0)).toBe("note");
    expect(kinds.at(-1)).toBe("clear-notes");
  }
});

test("a route's turn requests count each turn verb call once: each room's prefix generate and every turn step", () => {
  // Solo: the prefix generate and two sends; a three-speaker round is still one send.
  expect(routeTurnRequests(["solo"])).toBe(3);
  expect(routeTurnRequests(["group"])).toBe(3);
  // Two cases in one room share its prefix; two rooms each write their own.
  expect(routeTurnRequests(["solo", "swipe"])).toBe(5);
  expect(routeTurnRequests(["solo", "narrator"])).toBe(6);
});
