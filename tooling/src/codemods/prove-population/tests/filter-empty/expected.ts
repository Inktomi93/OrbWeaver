import { expect, test } from "@orb/testkit/node";
import { nonEmpty, present } from "@orb/testkit/iso";

test("filtered", async () => {
  const rows = [1, 2];
  expect(nonEmpty(rows).filter((row) => row > 2)).toEqual([]);
  expect(nonEmpty(rows).filter((row) => row > 2)).toStrictEqual([]);
  expect(nonEmpty(rows).filter((row) => row > 2)).toHaveLength(0);
  expect(nonEmpty(rows).filter((row) => row > 2).length).toBe(0);
  expect(nonEmpty(rows).filter((row) => row > 2), "no row passes two").toEqual([]);
  expect(nonEmpty((await load())).filter((row) => row > 2)).toEqual([]);
  expect(nonEmpty(present(turn).events).filter((event) => event.kind === "error")).toEqual([]);
  expect(nonEmpty(rows.map((row) => row * 2)).filter((row) => row > 4)).toEqual([]);
  expect(
    nonEmpty(report.findings).filter(
      ({ fatal }) => fatal === true,
    ),
  ).toEqual([]);
  expect(rows.filter((row) => row > 2)).not.toEqual([]);
  expect(rows.filter((row) => row > 0)).toEqual([1]);
  expect(rows.filter((row) => row > 0)).toHaveLength(1);
  expect(rows.filter((row) => row > 0).length).toBe(1);
  expect(rows?.filter((row) => row > 2)).toEqual([]);
  expect(nonEmpty(rows).filter((row) => row > 2)).toEqual([]);
  expect(rows.map((row) => row * 2)).toEqual([]);
  expect(rows.filter((row) => row > 0)).toEqual(rows);
});
