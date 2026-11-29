// The leaderboard and momentum rows carry each character's handle and the library's verdict on whether its name is shared,
// the same verdict character.list gives the library row: it counts every owned character, played or not, case-insensitively.
// @subject packages/server/src/domain/stats/verbs/leaderboard.ts
// @subject packages/server/src/domain/stats/verbs/momentum.ts
import { createCharacterSchema } from "@orb/contracts/character";
import type { CharacterId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";

test("leaderboard and momentum rows flag a name another owned character shares, and carry the handle", async ({ harness, ownerCaller }) => {
  const owner = await harness.principalFor(harness.ownerId);
  const seat = async (handle: string, name: string, played: boolean): Promise<CharacterId> => {
    const character = await harness.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ handle, name, description: `The ${handle} card`, greetings: [{ text: `${name} looks up.` }] }),
    });
    if (played) {
      const room = await harness.services.chat.startChat({ principal: owner, characterIds: [character.id] });
      await harness.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
    }
    return character.id;
  };
  const tamsin = await seat("tamsin", "Tamsin", true);
  const tamsinMoor = await seat("tamsin-moor", "Tamsin", true);
  const mara = await seat("mara", "Mara", true);
  // Never played, so it ranks nowhere, yet it still makes Mara's name a shared one.
  await seat("mara-of-the-hill", "mara", false);
  const rowan = await seat("rowan", "Rowan", true);

  const labelOf = (row: { readonly characterId: CharacterId; readonly handle: string; readonly nameIsAmbiguous: boolean }): [string, boolean] => [
    row.handle,
    row.nameIsAmbiguous,
  ];
  const expected = new Map<CharacterId, [string, boolean]>([
    [tamsin, ["tamsin", true]],
    [tamsinMoor, ["tamsin-moor", true]],
    [mara, ["mara", true]],
    [rowan, ["rowan", false]],
  ]);

  // The seeded library ranks too; the case reads the characters it seated.
  const seated = <T extends { readonly characterId: CharacterId }>(rows: readonly T[]): T[] => rows.filter((row) => expected.has(row.characterId));
  const board = await ownerCaller.stats.leaderboard({});
  expect(new Map(seated(board.rows).map((row) => [row.characterId, labelOf(row)]))).toEqual(expected);

  const momentum = await ownerCaller.stats.momentum();
  expect(new Map(seated(momentum).map((bucket) => [bucket.characterId, labelOf(bucket)]))).toEqual(expected);
});

test("Stats treats names that differ only in a non-ASCII capital as one shared name", async ({ harness, ownerCaller }) => {
  const owner = await harness.principalFor(harness.ownerId);
  const played = async (handle: string, name: string): Promise<CharacterId> => {
    const character = await harness.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ handle, name, description: `The ${handle} card`, greetings: [{ text: `${name} looks up.` }] }),
    });
    const room = await harness.services.chat.startChat({ principal: owner, characterIds: [character.id] });
    await harness.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
    return character.id;
  };
  const capital = await played("elodie-capital", "Élodie");
  const lower = await played("elodie-lower", "élodie");

  const board = await ownerCaller.stats.leaderboard({});
  const verdicts = new Map(board.rows.map((row) => [row.characterId, row.nameIsAmbiguous]));
  expect([verdicts.get(capital), verdicts.get(lower)]).toEqual([true, true]);
});
