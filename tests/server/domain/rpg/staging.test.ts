// A staged patch that would break the snapshot state's shape is refused as data before it reaches the turn's patch
// log, so the flush's fold never replays it into stored state. Production entry: `createRpgStagingStore` through the
// rpg domain door, the owner the composition root builds. Layer: server unit (a pure in-process accumulator).
// @subject packages/server/src/domain/rpg/staging.ts

import type { RpgSnapshotState } from "@orb/contracts/rpg";
import { rpgSnapshotStateSchema } from "@orb/contracts/rpg";
import { ID_PREFIX } from "@orb/kit/ids";
import { createRpgStagingStore } from "@orb/server/domain/rpg";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const LOCATION = "The docks";

function baseState(): RpgSnapshotState {
  return rpgSnapshotStateSchema.parse({ clock: null, calendarDate: null, weather: null, fieldLocks: null, location: LOCATION });
}

test("a shape-breaking patch is dropped before staging, and a good patch beside it still stages", () => {
  const turnId = createSeededIds().typeId(ID_PREFIX.chatTurn);
  const staging = createRpgStagingStore();
  staging.ensure(turnId, baseState());

  // `location` is a non-nullable leaf, so the merge-clear `null` would leave the state invalid.
  const refused = staging.stage(turnId, { location: null });
  const kept = staging.stage(turnId, { calendarDate: "Spring 3" });

  expect(refused.ok).toBe(false);
  expect(kept.ok).toBe(true);
  const flush = staging.take(turnId);
  expect(flush?.patches.map((entry) => entry.patch)).toEqual([{ calendarDate: "Spring 3" }]);
  expect(flush?.state.location).toBe(LOCATION);
  expect(flush?.state.calendarDate).toBe("Spring 3");
});
