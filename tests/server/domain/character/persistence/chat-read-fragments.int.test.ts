// The two predicates the character domain builds for chat's own statements scope as the joins they replaced: the
// ownership fragment matches only the named owner's cards, and the name fragment only a card whose name fits the
// pattern, whatever room the seat is in.
// @subject packages/server/src/domain/character/persistence/chat-reads.ts
import { createCharacterSchema } from "@orb/contracts/character";
import { chatParticipants } from "@orb/db";
import { databaseHandle } from "@orb/db/wiring-driver";
import type { CharacterId } from "@orb/kit/ids";
import { createCharacterNameLikeSql, createCharacterOwnedSql } from "@orb/server/domain/character";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import type { SQL } from "drizzle-orm";

interface Seated {
  readonly own: CharacterId;
  readonly foreign: CharacterId;
}

// One room per owner, each seating that owner's card, so the seat table holds a row the fragment must keep and one it
// must drop.
async function seatTwoOwners(harness: ServerTestHarness): Promise<Seated & { readonly strangerId: ServerTestHarness["ownerId"] }> {
  const owner = await harness.principalFor(harness.ownerId);
  const stranger = await harness.principalFor((await harness.actor()).id);
  const own = await harness.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ handle: "warden", name: "Warden Ash", description: "Keeps the ledgers." }),
  });
  const foreign = await harness.services.character.create({
    principal: stranger,
    input: createCharacterSchema.parse({ handle: "rowan", name: "Rowan", description: "A smith." }),
  });
  await harness.services.chat.startChat({ principal: owner, characterIds: [own.id], opening: "none" });
  await harness.services.chat.startChat({ principal: stranger, characterIds: [foreign.id], opening: "none" });
  return { own: own.id, foreign: foreign.id, strangerId: stranger.userId };
}

async function seatedWhere(harness: ServerTestHarness, predicate: SQL): Promise<CharacterId[]> {
  const rows = await harness.db.select({ characterId: chatParticipants.characterId }).from(chatParticipants).where(predicate);
  return rows.flatMap((row) => (row.characterId === null ? [] : [row.characterId]));
}

test("the ownership fragment keeps only the named owner's seated cards", async ({ harness }) => {
  const { own, foreign, strangerId } = await seatTwoOwners(harness);
  const owned = createCharacterOwnedSql(databaseHandle(harness.db));

  expect(await seatedWhere(harness, owned(chatParticipants.characterId, harness.ownerId))).toEqual([own]);
  expect(await seatedWhere(harness, owned(chatParticipants.characterId, strangerId))).toEqual([foreign]);
});

test("the name fragment matches a seated card by its name, and no other card", async ({ harness }) => {
  const { own } = await seatTwoOwners(harness);
  const named = createCharacterNameLikeSql(databaseHandle(harness.db));

  expect(await seatedWhere(harness, named(chatParticipants.characterId, "%warden%"))).toEqual([own]);
  expect(await seatedWhere(harness, named(chatParticipants.characterId, "%ember%"))).toEqual([]);
});
