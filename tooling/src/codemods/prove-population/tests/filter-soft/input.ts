import { expect, test } from "@orb/testkit/node";

test("soft", () => {
  expect
    .soft(
      stability.movements.filter(({ animated }) => !animated),
      "moved with no running animation",
    )
    .toEqual([]);
  expect.soft(rows.every((row) => row > 0)).toBe(true);
  expect.hard(rows.filter((row) => row > 2)).toEqual([]);
});
