// @subject packages/client/src/lib/compose-axis-words.ts
// The readout names the samplers a preset sets that its route drops as the preset's own values.

import { unsentSamplersLine } from "@orb/client/lib";
import { expect, test } from "@orb/testkit/node";

test("every unsent sampler is named, in the order given", () => {
  const labels = ["top-k", "min-p", "seed"];
  const line = unsentSamplersLine(labels);
  const positions = labels.map((label) => line.indexOf(label));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual(positions.toSorted((a, b) => a - b));
});
