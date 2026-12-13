// A host handoff is the nominating host's offer: once that host leaves or is disabled, the nominee's accept is refused,
// and while the host is present and enabled the same nomination is accepted. A host departs only by leaving, which
// archives the room and clears the nomination; a host's kick of their own seat is refused. The swap re-proves the
// nomination and the outgoing host's seat in its own batch, so a leave during the accept cannot land a promotion. A
// host's leave re-proves the host seat in its own batch, so a leave that commits after a swap leaves as a member.
// @subject packages/server/src/domain/chat/guard.ts
// @subject packages/server/src/domain/chat/verbs/participants.ts
// @subject packages/server/src/domain/chat/persistence/participant.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshHeldDb, seedCharacter, seedChatInvite } from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { CHAT_OP_CODES } from "#server/domain/chat/contract/errors.ts";

// Invites are multi-human verbs, so the root runs a multi-human auth mode.
const MULTI_HUMAN = { env: { [AUTH_MODE_KEY]: "forward-header", [AUTH_FALLBACK_KEY]: "deny" } } as const;

interface NominatedRoom {
  readonly admin: Principal;
  readonly host: Principal;
  readonly nominee: Principal;
  readonly chatId: ChatId;
}

// The host is not the box owner, so the owner can disable them. A seated host-owned character makes the accept read
// the nominee's cards before its swap, which is where a race can enter.
async function nominatedRoom(root: ServerTestHarness, seatCharacter = false): Promise<NominatedRoom> {
  const admin = await root.principalFor(root.ownerId);
  const host = await root.principalFor((await root.actor()).id);
  const nominee = await root.principalFor((await root.actor()).id);
  const characterIds = seatCharacter
    ? [(await seedCharacter(root, { principal: host, input: createCharacterSchema.parse({ handle: "guide", name: "Guide", description: "" }) })).view.id]
    : [];
  const room = await (await root.internalCallerFor(host.userId)).chat.startChat({ characterIds, opening: "none" });
  const chatId = room.chat.id;
  const invite = await seedChatInvite(root, { principal: host, chatId, input: { invitedHandle: nominee.handle } });
  await (await root.internalCallerFor(nominee.userId)).invites.acceptInvite({ inviteId: invite.inviteId });
  await root.services.chat.nominateHostHandoff({ principal: host, chatId, userId: nominee.userId, offer: { copyCharacters: true, copyGmPreset: false } });
  expect((await root.services.chat.getChat({ principal: nominee, chatId })).pendingHostUserId).toBe(nominee.userId);
  return { admin, host, nominee, chatId };
}

async function hostOf(root: ServerTestHarness, room: NominatedRoom): Promise<readonly unknown[]> {
  const { participants } = await (await root.internalCallerFor(room.nominee.userId)).chat.getChat({ chatId: room.chatId });
  return participants.filter((seat) => seat.role === "host" && seat.leftSeq === null).map((seat) => seat.userId);
}

test("a host's self-leave clears their nomination, and the nominee's accept is refused as a lapsed offer", async () => {
  await using root = await createServerHarness(MULTI_HUMAN);
  const room = await nominatedRoom(root);
  await root.services.chat.selfLeave({ principal: room.host, chatId: room.chatId });
  expect((await root.services.chat.getChat({ principal: room.nominee, chatId: room.chatId })).pendingHostUserId).toBeNull();
  await expect(root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.handoffHostGone,
  });
  expect(await hostOf(root, room)).toEqual([]);
});

test("a host's kick of their own seat is refused, so the host stays seated and the nomination is still accepted", async () => {
  await using root = await createServerHarness(MULTI_HUMAN);
  const room = await nominatedRoom(root);
  await expect(root.services.chat.kick({ principal: room.host, chatId: room.chatId, userId: room.host.userId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.kickSelf,
  });
  expect(await hostOf(root, room)).toEqual([room.host.userId]);
  await root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId });
  expect(await hostOf(root, room)).toEqual([room.nominee.userId]);
  // With a present host and no nomination, an accept is refused as not the nominee, not as a lapsed offer.
  await expect(root.services.chat.acceptHostHandoff({ principal: room.host, chatId: room.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.notTurnOwner,
  });
});

test("a disabled host's nomination is refused, and the same nomination is accepted once the host is enabled again", async () => {
  await using root = await createServerHarness(MULTI_HUMAN);
  const room = await nominatedRoom(root);
  await root.services.admin.setEnabled({ principal: room.admin, userId: room.host.userId, enabled: false });
  await expect(root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.handoffHostGone,
  });
  expect(await hostOf(root, room)).toEqual([room.host.userId]);

  await root.services.admin.setEnabled({ principal: room.admin, userId: room.host.userId, enabled: true });
  await root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId });
  expect(await hostOf(root, room)).toEqual([room.nominee.userId]);
  expect((await root.services.chat.getChat({ principal: room.nominee, chatId: room.chatId })).pendingHostUserId).toBeNull();
});

test("a host who leaves while the accept prepares its swap keeps the room hostless, and the accept is refused as a lapsed offer", async () => {
  await using root = await createServerHarness(MULTI_HUMAN);
  const room = await nominatedRoom(root, true);
  const getCard = root.services.character.getCard.bind(root.services.character);
  let left = false;
  // The accept reads the nominee's cards after its gate and before its swap; the host leaves inside that window.
  const raced = vi.spyOn(root.services.character, "getCard").mockImplementation(async (params) => {
    if (!left) {
      left = true;
      await root.services.chat.selfLeave({ principal: room.host, chatId: room.chatId });
    }
    return getCard(params);
  });
  await expect(root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.handoffHostGone,
  });
  expect(raced).toHaveBeenCalled();
  expect(left).toBe(true);
  expect(await hostOf(root, room)).toEqual([]);
  const chat = await root.services.chat.getChat({ principal: room.nominee, chatId: room.chatId });
  expect(chat.archived).toBe(true);
  expect(chat.pendingHostUserId).toBeNull();
});

test("a host's leave that commits after the nominee's accept leaves the new host's room open", async () => {
  using held = await freshHeldDb();
  await using root = await createServerHarness({ ...MULTI_HUMAN, db: held.db });
  const room = await nominatedRoom(root);
  // The leave reads the host role, then its batch waits while the nominee's accept swaps the roles.
  const gate = held.hold(/^update "chats" set "archived"/u);
  let pending: Promise<void> | undefined;
  try {
    const leave = root.services.chat.selfLeave({ principal: room.host, chatId: room.chatId });
    pending = leave.catch(() => undefined);
    await gate.reached;
    gate.disarm();
    await root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId });
    gate.release();
    await leave;
  } finally {
    gate.release();
    await pending;
  }
  expect(await hostOf(root, room)).toEqual([room.nominee.userId]);
  const chat = await root.services.chat.getChat({ principal: room.nominee, chatId: room.chatId });
  expect(chat.archived).toBe(false);
  // The roster lists present seats only: the old host left, and the nominee stays as the room's one human.
  expect(chat.participants.flatMap((seat) => (seat.userId === null ? [] : [seat.userId]))).toEqual([room.nominee.userId]);
});

test("a re-nomination while the accept prepares its swap refuses the first nominee as not the nominee", async () => {
  await using root = await createServerHarness(MULTI_HUMAN);
  const room = await nominatedRoom(root, true);
  const other = await root.principalFor((await root.actor()).id);
  const invite = await seedChatInvite(root, { principal: room.host, chatId: room.chatId, input: { invitedHandle: other.handle } });
  await (await root.internalCallerFor(other.userId)).invites.acceptInvite({ inviteId: invite.inviteId });
  const getCard = root.services.character.getCard.bind(root.services.character);
  let renominated = false;
  // The host moves the offer to another member inside the window between the accept's gate and its swap.
  vi.spyOn(root.services.character, "getCard").mockImplementation(async (params) => {
    if (!renominated) {
      renominated = true;
      await root.services.chat.nominateHostHandoff({ principal: room.host, chatId: room.chatId, userId: other.userId });
    }
    return getCard(params);
  });
  await expect(root.services.chat.acceptHostHandoff({ principal: room.nominee, chatId: room.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.notTurnOwner,
  });
  expect(renominated).toBe(true);
  expect(await hostOf(root, room)).toEqual([room.host.userId]);
  expect((await root.services.chat.getChat({ principal: room.nominee, chatId: room.chatId })).pendingHostUserId).toBe(other.userId);
});
