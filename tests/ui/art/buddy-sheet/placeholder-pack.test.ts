// The shipped placeholder sheet's atlas parses, and every row it names fits the sheet's grid and timings.
// @subject packages/ui/src/art/buddy-sheet/index.ts

import { expect, test } from "@orb/testkit/node";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

test("the shipped placeholder sheet has one row per state, each within its grid", () => {
  const { atlas } = BUDDY_PLACEHOLDER_SHEET;
  expect(atlas.states.map((state) => state.row).toSorted((a, b) => a - b)).toEqual(Array.from({ length: atlas.rows }, (_, row) => row));
  for (const state of atlas.states) {
    expect(state.frames).toBeLessThanOrEqual(atlas.columns);
    expect(state.durationsMs).toHaveLength(state.frames);
  }
});
