import { expect, test } from "vitest";
import { parseReply } from "../../../tooling/src/scan/engine.ts";

test("parses", () => {
  expect(parseReply(" a ")).toBe("a");
});
