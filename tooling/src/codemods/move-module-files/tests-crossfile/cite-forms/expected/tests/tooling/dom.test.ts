import { expect, test } from "vitest";
import { dom } from "../../tooling/src/scans/dom/dom-scan.ts";

const SOURCE = "tooling/src/scans/dom/dom-scan.ts";
const AT = "tooling/src/scans/dom/dom-scan.ts:1";
const OTHER = "tooling/src/graph/held.ts";

test("reads", () => {
  expect([dom, SOURCE, AT, OTHER]).toHaveLength(4);
});
