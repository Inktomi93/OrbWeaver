import { expect, test } from "@orb/testkit/node";
import { nonEmpty } from "@orb/testkit/iso";

test("planned", () => {
  const found: string[] = [];
  expect(found.filter((line) => line.startsWith("E"))).toEqual([]);
  expect(rows.filter((row) => row > 2)).toEqual([]); expect(found.filter((line) => line === "x")).toEqual([]);
  expect(rows.filter((row) => row > 2)).toHaveLength(0);
});
