// @subject packages/server/src/domain/buddy/substrate/prompt.ts
// The ask tool's description is the model's only statement of what the call does (D370): the call holds the turn, its
// answer is the call's result, and the same build continues. A description that ends the turn teaches the old shape.
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/node";
import { BUDDY_TOOL_DESCRIPTIONS } from "#server/domain/buddy/substrate/prompt.ts";

test("the ask tool's description tells the model the call holds the turn and returns the answer", () => {
  const description = BUDDY_TOOL_DESCRIPTIONS[BUDDY_ASK_TOOL];
  expect(description).toContain("holds your turn");
  expect(description).toContain("returns their answer as its result");
  expect(description).toContain("same build continues");
  expect(description).not.toContain("end your turn");
  expect(description).not.toContain("next turn");
});
