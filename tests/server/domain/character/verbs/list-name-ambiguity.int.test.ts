// The library flags a name another owned character shares, folding case the way a reader does: "Élodie" and "élodie" are one name.
// @subject packages/server/src/domain/character/verbs/list.ts
// Entry: `character.list` through the composed root. Layer: integration, because the verdict is a persistence read and the
// summary projection together. Red: the read folds a name in SQL with `lower()`, which leaves "É" alone, so the two cards stay unflagged.
import { createCharacterSchema } from "@orb/contracts/character";
import type { CharacterId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";

test("character.list flags two cards whose names differ only in a non-ASCII capital, and leaves a lone name alone", async ({ harness }) => {
  const owner = await harness.principalFor(harness.ownerId);
  const seat = async (handle: string, name: string): Promise<CharacterId> => {
    const character = await harness.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ handle, name, description: `The ${handle} card`, greetings: [{ text: `${name} looks up.` }] }),
    });
    return character.id;
  };
  const capital = await seat("elodie-capital", "Élodie");
  const lower = await seat("elodie-lower", "élodie");
  const lone = await seat("brigitte", "Brigitte");

  const { items } = await harness.services.character.list({ principal: owner, limit: 50 });
  const verdicts = new Map(items.map((row) => [row.id, row.nameIsAmbiguous]));
  expect([capital, lower, lone].map((id) => verdicts.get(id))).toEqual([true, true, false]);
});
