import { expect, test } from "vitest";
import { parseReply } from "../../../tooling/src/reply/reply.ts";

test("parses", () => {
  expect(parseReply(" a ")).toBe("a");
});
