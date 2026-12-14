// @subject packages/contracts/src/preset/controls.ts
import { offerOf, statedOn } from "@orb/contracts/preset";
import { expect, test } from "vitest";

test("an offer and a stated level", () => {
  expect(offerOf(1)).toBe(true);
  expect(statedOn(1)).toBe(2);
});
