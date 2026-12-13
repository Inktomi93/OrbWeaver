import { expect, test } from "@orb/testkit/node";
import { nonEmpty } from "@orb/testkit/iso";

test("planned", () => {
  // A line added above the planned sites after the plan was keyed.
  const found: string[] = [];
  expect(found.filter((line) => line.startsWith("E"))).toEqual([]);
  expect(nonEmpty(rows).filter((row) => row > 2)).toEqual([]); expect(found.filter((line) => line === "x")).toEqual([]);
  expect(nonEmpty(rows).filter((row) => row > 2)).toHaveLength(0);
});
