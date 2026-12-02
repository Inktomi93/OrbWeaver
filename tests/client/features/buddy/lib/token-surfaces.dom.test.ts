// The familiar has three token numbers, and only one of them is the window (4524): the session's context size, one
// reply's output cap, and a workspace's spend. Three surfaces bound three different things, so each carries its own
// name; a copy pass that collapses two of them back into "the token limit" fails here. This is the naming invariant,
// not the prose: the note each surface draws beside its name is the surface's own business.
import { expect, test } from "@orb/testkit/node";
import { CONTEXT_SIZE_NAME, WORKSHOP_LIMIT_TOKENS_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import { PRESET_MAX_OUTPUT_LABEL } from "#client/features/preset/lib/preset-names.ts";

test("the familiar's three token settings carry three distinct names", () => {
  const names = [CONTEXT_SIZE_NAME, PRESET_MAX_OUTPUT_LABEL, WORKSHOP_LIMIT_TOKENS_NAME];
  // Distinct by name, so a reader can tell the history bound from the reply cap from the spend cap wherever they meet.
  expect(new Set(names).size).toBe(names.length);
});
