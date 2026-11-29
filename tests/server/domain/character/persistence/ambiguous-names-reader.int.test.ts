// The name-collision reader another domain is handed (stats momentum passes one name per reply bucket over all history)
// answers for any number of names: no name is bound into the statement, so SQLite's bound-variable cap never reaches it.
// @subject packages/server/src/domain/character/persistence/queries.ts
import { createCharacterSchema } from "@orb/contracts/character";
import { databaseHandle } from "@orb/db/wiring-driver";
import { createReadAmbiguousCharacterNames } from "@orb/server/domain/character";
import { expect, test } from "@orb/testkit/node";

// Past node:sqlite's 32766 bound variables whether or not repeats collapse.
const DISTINCT_STRANGERS = 33_000;
const BUCKETS_PER_NAME = 2;

test("a name list past SQLite's variable cap, full of repeats, still names the one shared name", async ({ harness }) => {
  const owner = await harness.principalFor(harness.ownerId);
  for (const handle of ["tamsin", "tamsin-moor"]) {
    await harness.services.character.create({ principal: owner, input: createCharacterSchema.parse({ handle, name: "Tamsin", description: "A drover." }) });
  }
  await harness.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ handle: "rowan", name: "Rowan", description: "A smith." }),
  });
  const strangers = Array.from({ length: DISTINCT_STRANGERS }, (_unused, index) => `stranger ${String(index)}`);
  const names = [...strangers, "Rowan", "Tamsin"].flatMap((name) => Array.from({ length: BUCKETS_PER_NAME }, () => name));

  const read = createReadAmbiguousCharacterNames(databaseHandle(harness.db));
  expect(await read(harness.ownerId, names)).toEqual(["tamsin"]);
});
