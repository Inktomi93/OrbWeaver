// The Den's pet and meters read the companion the server works out: sleep outranks any build, a session at rest shows the
// companion's own pose, the bond bar spans only the current tier, and the stat meters share a scale the top stat grows.
// A build whose model could not be reached waits to continue, as a step-limit stop does, and never shows the hurt pose.

import { BUDDY_BOND_TIER_XP } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/node";
import { DEN_RESTATEMENT_LINE } from "#client/features/buddy/lib/buddy-copy.ts";
import type { BuddyTranscriptEntry, BuildState, DenEnding } from "#client/features/buddy/lib/den-model.ts";
import { BUILD_STATE_POSE, buildWaitsToContinue, denBondProgress, denLines, denPose, denStatScale } from "#client/features/buddy/lib/den-model.ts";

const AWAKE = { mood: "curious", pose: "thinking", asleep: false } as const;
const STATS = { lore: 1, wit: 2, warmth: 3, mischief: 4, focus: 5 };
// Every build state, so a new one fails tsc here until the sleep case covers it.
const EVERY_STATE: Readonly<Record<BuildState, BuildState>> = {
  idle: "idle",
  queued: "queued",
  building: "building",
  proposal: "proposal",
  asking: "asking",
  finished: "finished",
  capped: "capped",
  "failed-checks": "failed-checks",
  "step-limit": "step-limit",
  "provider-failed": "provider-failed",
  failed: "failed",
  stopped: "stopped",
};

test("a sleeping buddy sleeps through every build state", () => {
  for (const state of Object.values(EVERY_STATE)) {
    expect(denPose(state, { ...AWAKE, asleep: true })).toBe("sleeping");
  }
});

test("a session at rest shows the companion's pose, and a running build shows the state's", () => {
  expect(denPose("idle", AWAKE)).toBe(AWAKE.pose);
  expect(denPose("stopped", AWAKE)).toBe(AWAKE.pose);
  expect(denPose("building", AWAKE)).toBe(BUILD_STATE_POSE.building);
  expect(denPose("capped", AWAKE)).toBe(BUILD_STATE_POSE.capped);
});

test("a build whose model could not be reached waits to continue, and is not hurt", () => {
  expect(buildWaitsToContinue("provider-failed")).toBe(true);
  expect(BUILD_STATE_POSE["provider-failed"]).not.toBe(BUILD_STATE_POSE.failed);
  // The control: failed checks are the user's code failing, which hurts and does not offer Continue.
  expect(BUILD_STATE_POSE["failed-checks"]).toBe(BUILD_STATE_POSE.failed);
  expect(buildWaitsToContinue("failed-checks")).toBe(false);
});

test("the bond bar spans the current tier only, and the last tier is a full bar", () => {
  const floor = BUDDY_BOND_TIER_XP.acquaintance;
  const next = BUDDY_BOND_TIER_XP.friend;
  expect(denBondProgress({ tier: "acquaintance", xp: floor + 3, nextTierXp: next })).toEqual({ value: 3, max: next - floor });
  expect(denBondProgress({ tier: "bestie", xp: BUDDY_BOND_TIER_XP.bestie + 999, nextTierXp: null })).toEqual({ value: 1, max: 1 });
});

test("the stat scale holds its floor while the stats are small, then follows the top stat past it", () => {
  const floor = denStatScale({ lore: 0, wit: 0, warmth: 0, mischief: 0, focus: 0 });
  expect(floor).toBeGreaterThan(STATS.focus);
  expect(denStatScale(STATS)).toBe(floor);
  expect(denStatScale({ ...STATS, wit: floor + 7 })).toBe(floor + 7);
});

const ENDED: DenEnding = { state: "finished", failedCheck: null, limitEstimate: null, error: null };

test("the console says the familiar reoriented after a compaction instead of printing the model's own notes", () => {
  const restated: BuddyTranscriptEntry = {
    kind: "assistant",
    seq: 1,
    text: "Goal: build a plugin.\nOpen state: nothing written yet.\nNext step: write main.ts.",
    reasoning: "",
    calls: [],
    usage: { tokensIn: null, tokensOut: null, costUsd: null },
    restatement: true,
  };
  expect(denLines([restated], ENDED).map((line) => (typeof line === "string" ? line : line.text))).toEqual([DEN_RESTATEMENT_LINE]);
  // The control: an ordinary reply still prints its own words.
  const reply: BuddyTranscriptEntry = { ...restated, restatement: false, text: "Ready." };
  expect(denLines([reply], ENDED).map((line) => (typeof line === "string" ? line : line.text))).toEqual(["Ready."]);
});
