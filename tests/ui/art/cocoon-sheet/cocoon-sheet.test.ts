// The shipped cocoon sheet's picture is the size its atlas says, and every row fits the grid and its timings.
// @subject packages/ui/src/art/cocoon-sheet/index.ts

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { COCOON_SHEET } from "@orb/ui/cocoon-sheet";

const PNG_HEADER_BYTES = 24;
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

test("the cocoon sheet picture is the size its atlas names, and each row fits the grid", () => {
  const { atlas, url } = COCOON_SHEET;
  const header = readFileSync(fileURLToPath(url)).subarray(0, PNG_HEADER_BYTES);
  expect({ width: header.readUInt32BE(PNG_WIDTH_OFFSET), height: header.readUInt32BE(PNG_HEIGHT_OFFSET) }).toEqual({
    width: atlas.width,
    height: atlas.height,
  });
  for (const state of atlas.states) {
    expect(state.frames).toBeLessThanOrEqual(atlas.columns);
    expect(state.durationsMs).toHaveLength(state.frames);
  }
});
