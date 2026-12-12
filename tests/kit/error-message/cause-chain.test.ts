// @subject packages/kit/src/error-message/index.ts
// The one cause walk: a thrown value and each `cause` beneath it, outermost first. A cycle ends at the link it revisits,
// a link with no `cause` ends the walk, and a non-Error link is walked like any other object.
import { causeChain } from "@orb/kit/error-message";
import { expect, test } from "@orb/testkit/node";

test("a chain is walked outermost first through every link, a non-Error one included, and ends where a link has no cause", () => {
  const root = new Error("root");
  const frame = { message: "frame", cause: root };
  const outer = new TypeError("outer", { cause: frame });

  expect([...causeChain(outer)]).toStrictEqual([outer, frame, root]);
  expect([...causeChain("thrown text")]).toStrictEqual(["thrown text"]);
  expect([...causeChain(undefined)]).toStrictEqual([]);
});

test("a chain that loops back on itself yields each link once and ends", () => {
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  Object.assign(first, { cause: second });

  expect([...causeChain(second)]).toStrictEqual([second, first]);
  // A link that is its own cause is one link.
  const self = new Error("self");
  Object.assign(self, { cause: self });
  expect([...causeChain(self)]).toStrictEqual([self]);
});
