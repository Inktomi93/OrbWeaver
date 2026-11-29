// The `--ids` grammar: lists and inclusive ranges expand to every id between, ascending and once; a malformed or
// backwards spec is one error sentence, never a partial list.

import { expect, test } from "@orb/testkit/tooling";
import { parseIdSpec } from "../../../../tooling/src/doc/index.ts";

test("a spec expands ranges inclusively, merges lists, and returns each id once, ascending", () => {
  expect(parseIdSpec("4218-4221,4230")).toEqual({ ids: [4218, 4219, 4220, 4221, 4230] });
  expect(parseIdSpec("9, 3-5 ,4")).toEqual({ ids: [3, 4, 5, 9] });
  expect(parseIdSpec("7-7")).toEqual({ ids: [7] });
});

test("a spec that is no list of ids and ranges is refused with the part that broke it", () => {
  expect(parseIdSpec("12,x")).toEqual({ error: '"x" is not an id or a range like 4218-4228' });
  expect(parseIdSpec("5-")).toEqual({ error: '"5-" is not an id or a range like 4218-4228' });
  expect(parseIdSpec("9-3")).toEqual({ error: "the range 9-3 runs backwards" });
  expect(parseIdSpec("1-99999")).toMatchObject({ error: expect.stringContaining("the range 1-99999 spans more than") });
});
