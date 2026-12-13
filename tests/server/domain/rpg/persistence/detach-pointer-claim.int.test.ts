// The host's dangling-pointer detach is an explicit host write, so on an unclaimed room it claims, after the stranger
// and member refusals; a detach on a room with no pointer is a no-op and leaves the husk a husk (D166).
// @subject packages/server/src/domain/chat/verbs/set-rpg-pointer.ts
// @subject packages/server/src/domain/rpg/verbs/game/detach-dangling-pointer.ts

import { rpgGames } from "@orb/db";
import { DomainForbiddenError, DomainNotFoundError } from "@orb/kit/errors";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedChatInvite, seedCorpusActors } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

async function listed(root: ServerTestHarness, host: Principal, chatId: ChatId): Promise<boolean> {
  return (await root.services.chat.listChats({ principal: host })).items.some(({ id }) => id === chatId);
}

test("the host's detach of a dangling pointer claims the unclaimed room, and the member and the stranger are refused first", async () => {
  await using root = await createServerHarness();
  const { owner: host } = await seedCorpusActors(root);
  const member = await root.principalFor((await root.actor()).id);
  const stranger = await root.principalFor((await root.actor()).id);
  const husk = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none", startAsGame: {} })).chat.id;
  // A dangle the product cannot produce on a husk: the game row goes, the pointer stays.
  await root.db.delete(rpgGames).where(eq(rpgGames.chatId, husk));
  expect((await root.services.chat.getChat({ principal: host, chatId: husk })).rpg).not.toBeNull();

  await expect(root.services.rpg.detachDanglingPointer({ principal: stranger, chatId: husk })).rejects.toBeInstanceOf(DomainNotFoundError);
  expect(await listed(root, host, husk)).toBe(false);

  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: husk });
  expect(await listed(root, host, husk)).toBe(true);
  expect((await root.services.chat.getChat({ principal: host, chatId: husk })).rpg).toBeNull();

  // An invite claims a room, so the member refusal runs on the claimed room: still refused, still no write.
  const invitation = await seedChatInvite(root, { principal: host, chatId: husk, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  await expect(root.services.rpg.detachDanglingPointer({ principal: member, chatId: husk })).rejects.toBeInstanceOf(DomainForbiddenError);
});

test("the host's detach on a room that never pointed at a game writes nothing and leaves the husk unclaimed", async () => {
  await using root = await createServerHarness();
  const { owner: host } = await seedCorpusActors(root);
  const plain = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none" })).chat.id;
  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: plain });
  expect(await listed(root, host, plain)).toBe(false);
  expect((await root.services.chat.getChat({ principal: host, chatId: plain })).rpg).toBeNull();
  // Positive control: a husk that does point at a vanished game is claimed by the same detach.
  const dangling = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none", startAsGame: {} })).chat.id;
  await root.db.delete(rpgGames).where(eq(rpgGames.chatId, dangling));
  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: dangling });
  expect(await listed(root, host, dangling)).toBe(true);
});
