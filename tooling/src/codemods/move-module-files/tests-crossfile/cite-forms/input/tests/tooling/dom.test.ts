import { expect, test } from "vitest";
import { dom } from "../../tooling/src/graph/dom.ts";

const SOURCE = "tooling/src/graph/dom.ts";
const AT = "tooling/src/graph/dom.ts:1";
const OTHER = "tooling/src/graph/held.ts";

test("reads", () => {
  expect([dom, SOURCE, AT, OTHER]).toHaveLength(4);
});
