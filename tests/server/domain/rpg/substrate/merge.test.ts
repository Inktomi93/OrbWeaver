// A patch key a model authored is read as the patch's own key. A key named like an inherited object member
// (`constructor`) is no keyed plane, so its array replaces whole, as any unkeyed array does.
// @subject packages/server/src/domain/rpg/substrate/merge.ts

import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { applyLockedPatch } from "#server/domain/rpg/substrate/merge.ts";

test("an array under a key named like an inherited member replaces whole, while a keyed plane still merges by element", () => {
  const base = {
    constructor: [{ id: "old", note: "kept" }],
    quests: [{ id: "q1", title: "Find the key" }],
  };
  const patch = {
    constructor: [{ id: "new" }],
    quests: [{ id: "q1", status: "open" }],
  };

  const merged = applyLockedPatch(base, patch, null);

  // The control: `quests` is a keyed plane, so its correlated element takes the patch per field and keeps the rest.
  expect(merged.quests).toEqual([{ id: "q1", title: "Find the key", status: "open" }]);
  expect(merged.constructor).toEqual([{ id: "new" }]);
});

test("a nested key named like an inherited member under a correlated actor element is no keyed plane either", () => {
  const actorRef = { kind: "user", userId: createSeededIds().uuid() };
  const base = { actorState: [{ actorRef, constructor: [{ id: "old" }] }] };
  const patch = { actorState: [{ actorRef, constructor: [{ id: "new" }] }] };

  const merged = applyLockedPatch(base, patch, null);

  expect(merged.actorState).toEqual([{ actorRef, constructor: [{ id: "new" }] }]);
});
