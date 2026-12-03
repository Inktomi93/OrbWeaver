// A failing property reports a seed to replay, and `fast-check-setup.ts` pins one by default. That promise only holds
// if every generated value is a pure function of the generator's own draws: a module-level id counter made the same
// seed mint different ids after any other property had drawn, and again after every shrink. The buddy parts are the
// arbitraries that carried the counter, so they are the ones this pins.
import { expect, test } from "@orb/testkit/node";
import { buddyParts } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";

test("the buddy arbitraries replay one seed to the same values", () => {
  const options = { seed: 42, numRuns: 5 } as const;
  expect(fc.sample(buddyParts, options)).toStrictEqual(fc.sample(buddyParts, options));
});
