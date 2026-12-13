import { expect, test } from "@orb/testkit/node";
import { nonEmpty } from "@orb/testkit/iso";

test("soft", () => {
  expect
    .soft(
      nonEmpty(stability.movements).filter(({ animated }) => !animated),
      "moved with no running animation",
    )
    .toEqual([]);
  expect.soft(nonEmpty(rows).every((row) => row > 0)).toBe(true);
  expect.hard(rows.filter((row) => row > 2)).toEqual([]);
});
