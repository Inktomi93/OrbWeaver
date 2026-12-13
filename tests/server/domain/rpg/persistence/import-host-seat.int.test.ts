// A chat bundle's re-import reaches the room the file first created through the importer's claim on its character,
// not through the host seat. After a handoff the ex-host still reaches that room, so the campaign overlay must refuse
// an importer who no longer holds the present host seat. No verb clears a room's game yet; the case removes the row
// directly, standing in for the verb that would make a handed-off room gameless.
// @subject packages/server/src/domain/rpg/persistence/portability-write.ts
// @subject packages/server/src/domain/import/verbs/import-chat-bundle.ts

import type { PortableFile } from "@orb/contracts/portability";
import { rpgGames } from "@orb/db";
import type { ChatId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { seedChatInvite } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { handoffActors } from "../../chat/substrate/handoff.fixtures.ts";

function chatArm(harness: ServerTestHarness): NonNullable<ReturnType<ServerTestHarness["app"]["portability"]["find"]>> {
  return present(harness.app.portability.find((entity) => entity.kind === "chat"));
}

async function gameIdsOf(harness: ServerTestHarness, chatId: ChatId): Promise<readonly string[]> {
  return (await harness.db.select({ id: rpgGames.id }).from(rpgGames).where(eq(rpgGames.chatId, chatId))).map((row) => row.id);
}

test("an ex-host re-importing the room's file after a handoff restores no campaign into the new host's gameless room", async ({ harness }) => {
  const { host, nominee, chat } = await handoffActors(harness);
  await harness.services.rpg.createGame({ principal: host, chatId: chat.id, mode: "lite" });
  expect(await harness.services.rpg.editSnapshot({ principal: host, chatId: chat.id, patch: { location: "The carried scene" } })).toEqual({ ok: true });
  const file: PortableFile = present(await harness.app.exportService.exportChatBundle({ principal: host, chatId: chat.id }));
  // The library no longer holds the room, so the file lands a fresh room the importer hosts.
  await harness.services.chat.delete({ principal: host, chatId: chat.id });
  await expect(chatArm(harness).importFile(host.userId, file)).resolves.toMatchObject({ ok: true, created: true });
  const hostCaller = await harness.internalCallerFor(host.userId);
  const roomId = present((await hostCaller.chat.listChats({ limit: 50 })).items[0]).id;
  // The positive control: the importer who hosts the room gets the carried campaign.
  expect(await gameIdsOf(harness, roomId)).toHaveLength(1);

  const invitation = await seedChatInvite(harness, { principal: host, chatId: roomId, input: { invitedHandle: nominee.handle } });
  await harness.services.chat.acceptInvite({ principal: nominee, inviteId: invitation.inviteId });
  await harness.services.chat.nominateHostHandoff({ principal: host, chatId: roomId, userId: nominee.userId });
  await harness.services.chat.acceptHostHandoff({ principal: nominee, chatId: roomId });
  await harness.db.delete(rpgGames).where(eq(rpgGames.chatId, roomId));
  expect(await gameIdsOf(harness, roomId)).toEqual([]);

  // The ex-host, now a member, imports the same file again; the import still claims the handed-off room.
  const again = await chatArm(harness).importFile(host.userId, file);
  expect(again).toMatchObject({ ok: true, created: false });
  expect(await gameIdsOf(harness, roomId)).toEqual([]);
});
