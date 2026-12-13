// A patch key a model authored is read as the patch's own key, and the merge answers a state only once the snapshot
// state's schema parsed it. A key named like an inherited object member (`constructor`) is no keyed plane and never
// reaches the state; a `null` cleared onto a non-nullable leaf is refused as data.
// @subject packages/server/src/domain/rpg/substrate/merge.ts

import type { RpgSnapshotState } from "@orb/contracts/rpg";
import { rpgSnapshotStateSchema } from "@orb/contracts/rpg";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { applyLockedPatch } from "#server/domain/rpg/substrate/merge.ts";

const QUEST_ID = "q1";

function stateWith(planes: Record<string, unknown>): RpgSnapshotState {
  return rpgSnapshotStateSchema.parse({ clock: null, calendarDate: null, weather: null, fieldLocks: null, ...planes });
}

test("a key named like an inherited member never reaches the state, while a keyed plane still merges by element", () => {
  const base = stateWith({ quests: [{ id: QUEST_ID, name: "Find the key", status: "active" }] });
  const patch = { constructor: [{ id: "new" }], quests: [{ id: QUEST_ID, status: "completed" }] };

  const merged = applyLockedPatch(base, patch, null);

  if (!merged.ok) {
    throw new Error(merged.reason);
  }
  // The control: `quests` is a keyed plane, so its correlated element takes the patch per field and keeps the rest.
  expect(merged.state.quests).toEqual([{ id: QUEST_ID, name: "Find the key", status: "completed", description: "", objectives: [] }]);
  expect(Object.hasOwn(merged.state, "constructor")).toBe(false);
});

test("a nested key named like an inherited member under a correlated actor element never reaches the state either", () => {
  const actorRef = { kind: "user", userId: createSeededIds().uuid() };
  const base = stateWith({ actorState: [{ actorRef }] });
  const patch = { actorState: [{ actorRef, constructor: [{ id: "new" }] }] };

  const merged = applyLockedPatch(base, patch, null);

  if (!merged.ok) {
    throw new Error(merged.reason);
  }
  expect(merged.state.actorState).toEqual(base.actorState);
  expect(Object.hasOwn(merged.state.actorState[0] ?? {}, "constructor")).toBe(false);
});

test("a null cleared onto a non-nullable leaf is refused, and a null on a nullable leaf clears it", () => {
  const base = stateWith({ location: "The docks", calendarDate: "Spring 3" });

  const refused = applyLockedPatch(base, { location: null }, null);
  const cleared = applyLockedPatch(base, { calendarDate: null }, null);

  expect(refused.ok).toBe(false);
  expect(cleared).toEqual({ ok: true, state: { ...base, calendarDate: null } });
});
