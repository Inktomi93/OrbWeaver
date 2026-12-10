// @subject packages/client/src/lib/compose-axis-words.ts
// The readout names the samplers a preset sets that its route drops as the preset's own values, agreeing in number.

import { unsentSamplersLine } from "@orb/client/lib";
import { expect, test } from "@orb/testkit/node";

test("one unsent sampler is named alone and agrees in the singular", () => {
  expect(unsentSamplersLine(["frequency penalty"])).toBe("Your frequency penalty isn't sent on this route");
});

test("several unsent samplers are joined with and, and agree in the plural", () => {
  expect(unsentSamplersLine(["frequency penalty", "presence penalty"])).toBe("Your frequency penalty and presence penalty aren't sent on this route");
  expect(unsentSamplersLine(["top-k", "min-p", "seed"])).toBe("Your top-k, min-p and seed aren't sent on this route");
});
