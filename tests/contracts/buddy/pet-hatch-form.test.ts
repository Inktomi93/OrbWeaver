// The hatch form admits a pet only when its pack holds the creature, and a variant only where the creature has variants:
// every Cozy Pixel Animals animal hatches with no variant, a Pulsar creature needs one of its own, and the default pet is a
// real animal of the default pack.
// @subject packages/contracts/src/buddy/index.ts

import { BUDDY_PET_DEFAULT, BUDDY_PET_PACK_IDS, BUDDY_PET_PACKS, buddyHatchFormSchema } from "@orb/contracts/buddy";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const COZY = "cozy-pixel-animals";
const PULSAR = "pulsarcp-fantasy-creatures";

// Every hatch names its model and the grants it takes; the pet is the only field these cases vary.
const connectionId = createSeededIds().typeId(ID_PREFIX.userConnection);
const hatches = (pet: unknown): boolean => buddyHatchFormSchema.safeParse({ connectionId, grants: [], pet }).success;

test("every animal of the default pack hatches with no variant, and a variant on one is refused", () => {
  const ids = Object.keys(BUDDY_PET_PACKS[COZY].creatures);
  expect(ids).toHaveLength(200);
  expect(ids.filter((creature) => !hatches({ pack: COZY, creature }))).toEqual([]);
  expect(hatches({ pack: COZY, creature: "fox", variant: "ember" })).toBe(false);
});

test("a creature with variants hatches only with one of its own", () => {
  expect(hatches({ pack: PULSAR, creature: "spirit-fox", variant: "ember" })).toBe(true);
  expect(hatches({ pack: PULSAR, creature: "spirit-fox", variant: "frost" })).toBe(false);
  expect(hatches({ pack: PULSAR, creature: "spirit-fox" })).toBe(false);
});

test("a creature the pack lacks is refused, including a name the creature table inherits", () => {
  expect(hatches({ pack: COZY, creature: "dragon" })).toBe(false);
  expect(hatches({ pack: COZY, creature: "constructor" })).toBe(false);
  expect(hatches({ pack: PULSAR, creature: "fox", variant: "spirit" })).toBe(false);
});

test("the default pet is the first pack's animal, and the first pack is the first a buddy row may name", () => {
  expect(hatches(BUDDY_PET_DEFAULT)).toBe(true);
  expect(BUDDY_PET_DEFAULT.pack).toBe(COZY);
  expect(BUDDY_PET_PACK_IDS[0]).toBe(COZY);
});
