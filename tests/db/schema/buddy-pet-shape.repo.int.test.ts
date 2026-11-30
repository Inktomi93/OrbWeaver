// A buddy row stores the pet its hatch picked: a Cozy Pixel Animals creature with no variant, a creature with one, or a
// made-your-own sheet, and the table refuses every other combination of pack, creature and variant. No production verb
// writes the row yet, so this suite owns the table's own checks (persistence tier).
// @subject packages/db/src/schema/buddy.ts
import { BUDDY_OWN_PET_PACK, BUDDY_PET_DEFAULT, BUDDY_TEMPERAMENT_STATS } from "@orb/contracts/buddy";
import { buddies } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import type { UserId } from "@orb/kit/ids";
import { createIdSource } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { freshDb } from "@orb/testkit/node/composed";
import { seedUser } from "@orb/testkit/node/rows";
import { eq } from "drizzle-orm";

// The table stores a variant beside any creature; which creatures have variants is the contract's rule.
const VARIANT_PET = { pack: BUDDY_PET_DEFAULT.pack, creature: BUDDY_PET_DEFAULT.creature, variant: "ember" } as const;
const HATCHED_AT = 1000;

function buddyRow(agentUserId: UserId): typeof buddies.$inferInsert {
  return {
    agentUserId,
    name: null,
    temperament: "steady",
    ...BUDDY_TEMPERAMENT_STATS.steady,
    bondXp: 0,
    mood: "content",
    moodAt: null,
    lastSeenAt: null,
    memoryOn: false,
    hatchedAt: HATCHED_AT,
    petPack: BUDDY_OWN_PET_PACK,
    petCreature: null,
    petVariant: null,
    petSheetAssetId: null,
  };
}

test("a pet with no variant is stored for a creature that has none, and the table refuses a pet of the wrong shape", async () => {
  using opened = await freshDb();
  const ids = createIdSource(createSeededIds().next);
  const cozy = (await seedUser(opened.db, {}, ids)).id;
  const variant = (await seedUser(opened.db, {}, ids)).id;
  const ownSheet = (await seedUser(opened.db, {}, ids)).id;
  const creatureless = (await seedUser(opened.db, {}, ids)).id;
  const variantOnOwn = (await seedUser(opened.db, {}, ids)).id;
  const creatureOnOwn = (await seedUser(opened.db, {}, ids)).id;

  // Accepted: the default Cozy pet with no variant reads back with a null variant, and the others keep their own shape.
  await opened.db.insert(buddies).values({ ...buddyRow(cozy), petPack: BUDDY_PET_DEFAULT.pack, petCreature: BUDDY_PET_DEFAULT.creature });
  await opened.db
    .insert(buddies)
    .values({ ...buddyRow(variant), petPack: VARIANT_PET.pack, petCreature: VARIANT_PET.creature, petVariant: VARIANT_PET.variant });
  await opened.db.insert(buddies).values(buddyRow(ownSheet));
  expect(
    await opened.db
      .select({ pack: buddies.petPack, creature: buddies.petCreature, variant: buddies.petVariant })
      .from(buddies)
      .where(eq(buddies.agentUserId, cozy)),
  ).toEqual([{ pack: BUDDY_PET_DEFAULT.pack, creature: BUDDY_PET_DEFAULT.creature, variant: null }]);
  expect(await opened.db.select({ variant: buddies.petVariant }).from(buddies).where(eq(buddies.agentUserId, variant))).toEqual([
    { variant: VARIANT_PET.variant },
  ]);

  // Refused: each is deliberate invalid input to the table's own check.
  const refusedByCheck = (insert: Promise<unknown>): Promise<void> =>
    expect(insert).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "check");
  await refusedByCheck(opened.db.insert(buddies).values({ ...buddyRow(creatureless), petPack: BUDDY_PET_DEFAULT.pack }));
  await refusedByCheck(opened.db.insert(buddies).values({ ...buddyRow(variantOnOwn), petVariant: VARIANT_PET.variant }));
  await refusedByCheck(opened.db.insert(buddies).values({ ...buddyRow(creatureOnOwn), petCreature: VARIANT_PET.creature }));
});
