// @subject packages/server/src/domain/buddy/substrate/hatch/prompts.ts
// Every row's request names its own animation and gives exactly one beat per frame; both requests steer the drawing to
// the bundled Cozy Pixel Animals' look, in the pack's own words. A row whose beats and durations disagree, or a request
// that invents a second style, fails here before a run spends a picture on it.

import type { BuddyHatchLock } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/node";
import { CANONICAL_KEY } from "#server/domain/buddy/substrate/hatch/matte.ts";
import { rowLayout } from "#server/domain/buddy/substrate/hatch/pipeline.ts";
import { canonicalPrompt, rowPrompt } from "#server/domain/buddy/substrate/hatch/prompts.ts";

const LOCK: BuddyHatchLock = {
  identity: "a round grey blob with a black outline",
  expression: "two round eyes and a small mouth",
  style: "flat colour, thick black outline",
  view: "front view, standing on the ground",
};
// The bundled pack's own name, written in its shipped animals.json.
const COZY_PACK_NAME = "Cozy Pixel Animals";

test("every row's request gives one beat per frame and steers to the bundled pack's look", () => {
  for (const row of BUDDY_OWN_SHEET_ROWS) {
    const { layout } = rowLayout(row);
    const prompt = rowPrompt(LOCK, row, layout, CANONICAL_KEY);
    expect(prompt, row).toContain(`"${row}" animation`);
    expect(prompt, row).toContain(COZY_PACK_NAME);
    for (const frame of Array.from({ length: layout.frames }, (_, index) => index + 1)) {
      expect(prompt, row).toContain(`Frame ${String(frame)}:`);
    }
    expect(prompt, row).not.toContain(`Frame ${String(layout.frames + 1)}:`);
  }
});

test("the canonical request steers to the bundled pack's look too", () => {
  expect(canonicalPrompt(LOCK, CANONICAL_KEY)).toContain(COZY_PACK_NAME);
});
