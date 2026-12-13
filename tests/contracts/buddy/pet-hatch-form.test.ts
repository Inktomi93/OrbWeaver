// The hatch form admits a pet only when its pack holds the creature: every Cozy Pixel Animals animal hatches, and the
// default pet is a real animal of the default pack.
// @subject packages/contracts/src/buddy/index.ts

import { BUDDY_PET_DEFAULT, BUDDY_PET_PACK_IDS, BUDDY_PET_PACKS, buddyHatchFormSchema } from "@orb/contracts/buddy";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const COZY = "cozy-pixel-animals";

// Every hatch names its model and the grants it takes; the pet is the only field these cases vary.
const connectionId = createSeededIds().typeId(ID_PREFIX.userConnection);
const hatches = (pet: unknown): boolean => buddyHatchFormSchema.safeParse({ connectionId, grants: [], pet }).success;

test("every animal of the default pack hatches", () => {
  const ids = Object.keys(BUDDY_PET_PACKS[COZY].creatures);
  expect(ids).toHaveLength(200);
  expect(nonEmpty(ids).filter((creature) => !hatches({ pack: COZY, creature }))).toEqual([]);
});

test("a creature the pack lacks is refused, including a name the creature table inherits", () => {
  expect(hatches({ pack: COZY, creature: "dragon" })).toBe(false);
  expect(hatches({ pack: COZY, creature: "constructor" })).toBe(false);
});

test("the default pet is the first pack's animal, and the first pack is the first a buddy row may name", () => {
  expect(hatches(BUDDY_PET_DEFAULT)).toBe(true);
  expect(BUDDY_PET_DEFAULT.pack).toBe(COZY);
  expect(BUDDY_PET_PACK_IDS[0]).toBe(COZY);
});
