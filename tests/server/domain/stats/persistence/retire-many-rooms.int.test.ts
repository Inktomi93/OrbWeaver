// A character seated in more rooms than one statement can bind deletes, and every one of those rooms leaves its owner's
// stats. The rooms are rows the product would take hours to start through its doors, so they are written here as
// copies of one room the product started.
// @subject packages/server/src/domain/stats/persistence/retire-canon.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { chatParticipants, chats } from "@orb/db";
import { chunkInsertRows } from "@orb/db/query";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { seedCharacter, seedChat, signedInBox } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

// One past SQLite's 32,766 bound variables in a room list alone, before the scan's own cursor and page size.
const ROOM_COUNT = 32_767;

test("deleting a character seated in more rooms than one statement binds takes every room out of the owner's stats", { tags: ["slow"] }, async () => {
  await using box = await signedInBox();
  const principal = await box.principalFor(box.ownerId);
  const { view: card } = await seedCharacter(box, {
    principal,
    input: createCharacterSchema.parse({ handle: "many-rooms", name: "Many rooms", description: "Sits in every room." }),
  });
  const { view: started } = await seedChat(box, { principal, characterIds: [card.id], opening: "none" });
  const room = await box.db.select().from(chats).where(eq(chats.id, started.chat.id)).get();
  const seats = await box.db.select().from(chatParticipants).where(eq(chatParticipants.chatId, started.chat.id));
  if (room === undefined) {
    throw new Error("the started room left no row");
  }
  const at = box.clock.now();
  const rooms = Array.from({ length: ROOM_COUNT }, () => ({ ...room, id: box.idSource.typeId(ID_PREFIX.chat), startedAt: at }));
  for (const chunk of chunkInsertRows(chats, rooms)) {
    await box.db.insert(chats).values(chunk);
  }
  const copies = rooms.flatMap(({ id }) => seats.map((seat) => ({ ...seat, id: box.idSource.typeId(ID_PREFIX.chatParticipant), chatId: id })));
  for (const chunk of chunkInsertRows(chatParticipants, copies)) {
    await box.db.insert(chatParticipants).values(chunk);
  }
  await box.services.stats.reconcile(box.ownerId);
  const before = (await box.services.stats.overview(box.ownerId))?.chats ?? 0;

  await box.services.character.remove({ principal, characterId: card.id });

  expect({ before: before >= ROOM_COUNT, left: before - ((await box.services.stats.overview(box.ownerId))?.chats ?? 0) }).toEqual({
    before: true,
    left: before,
  });
});
