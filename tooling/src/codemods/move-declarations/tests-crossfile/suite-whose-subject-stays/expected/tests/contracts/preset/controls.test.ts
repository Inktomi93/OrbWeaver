// @subject packages/contracts/src/preset/controls.ts
import { offerOf } from "@orb/contracts/preset";
import { statedOn } from "#inference/contract/resolved.ts";
import { expect, test } from "vitest";

test("an offer and a stated level", () => {
  expect(offerOf(1)).toBe(true);
  expect(statedOn(1)).toBe(2);
});
