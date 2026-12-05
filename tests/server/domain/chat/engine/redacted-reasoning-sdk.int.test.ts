// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/server/src/domain/chat/verbs/fork.ts
// The agent-sdk route marks a reply redacted when the executable's assistant frames carry a redacted thinking block, the
// opaque payload never reaches a view, and a fork copies the mark wherever it copies the reasoning: a host fork keeps it,
// and a non-host fork of a deception game loses it with the reasoning, so the copy does not tell its new host that a
// thought was hidden. The SDK's Query, the runner and the fork verb are the shipped ones; only the executable's bytes are
// scripted.
import type { Principal } from "@orb/contracts/identity";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { SdkPolicyRoom } from "@orb/testkit/node/composed";
import { sdkRoom, seedChatInvite, seedRpgGame } from "@orb/testkit/node/composed";

const server = { ids: createSeededIds() } as const;
const REDACTED_PAYLOAD = "REDACTED-PAYLOAD";
const REDACTED_FRAME = {
  slot: "frame-1",
  frame: { type: "assistant", message: { role: "assistant", content: [{ type: "redacted_thinking", data: REDACTED_PAYLOAD }], ["stop_reason"]: null } },
};

type Room = SdkPolicyRoom;

const assistantMarks = async (room: Room, principal: Principal, chatId: Room["h"]["chatId"]): Promise<boolean[]> =>
  (await room.h.root.services.chat.listMessages({ principal, chatId })).messages.filter((row) => row.role === "assistant").map((row) => row.reasoningRedacted);

/** A room whose one reply carries a redacted thinking block and whose chat a second human has joined. */
async function redactedRoom(options: { readonly deception: boolean }): Promise<{ readonly room: Room; readonly member: Principal }> {
  await using construction = new AsyncDisposableStack();
  const room = construction.use(await sdkRoom({ server, policy: { frames: [REDACTED_FRAME] } }));
  const { root, owner, chatId } = { root: room.h.root, owner: room.h.owner, chatId: room.h.chatId };
  const member = await root.principalFor((await root.actor()).id);
  if (options.deception) {
    await seedRpgGame(root, { principal: owner, chatId, mode: "lite" });
    await root.services.rpg.updateConfig({ principal: owner, chatId, patch: { deception: true } });
  }
  expect((await room.turn()).aborted).toBe(false);
  const invite = await seedChatInvite(root, { principal: owner, chatId, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invite.inviteId });
  construction.move();
  return { room, member };
}

test("a redacted thinking block marks the agent-sdk reply redacted on every read, and a plain reply is not", { tags: ["slow"] }, async () => {
  await using plain = await sdkRoom({ server });
  expect((await plain.turn()).aborted).toBe(false);
  expect(await assistantMarks(plain, plain.h.owner, plain.h.chatId), "the premise: an ordinary reply is not marked").toEqual([false]);

  const { room } = await redactedRoom({ deception: false });
  await using _room = room;
  expect(await assistantMarks(room, room.h.owner, room.h.chatId)).toEqual([true]);
  const listed = await room.h.root.services.chat.listMessages({ principal: room.h.owner, chatId: room.h.chatId });
  expect(JSON.stringify(listed)).not.toContain(REDACTED_PAYLOAD);
});

test("a host fork of a deception game keeps the redacted mark, and the forker who joined as a member loses it with the reasoning", {
  tags: ["slow"],
}, async () => {
  const { room, member } = await redactedRoom({ deception: true });
  await using _room = room;
  const { root, owner, chatId } = { root: room.h.root, owner: room.h.owner, chatId: room.h.chatId };
  const hostFork = await root.services.chat.forkChat({ principal: owner, chatId });
  expect(await assistantMarks(room, owner, hostFork.chat.id), "the host reads the whole reasoning channel, mark included").toEqual([true]);

  // The member reads the source with the channel cut, so the mark is hidden from them there too.
  expect(await assistantMarks(room, member, chatId)).toEqual([false]);
  await root.services.chat.selfLeave({ principal: owner, chatId });
  const memberFork = await root.services.chat.forkChat({ principal: member, chatId });
  expect(await assistantMarks(room, member, memberFork.chat.id)).toEqual([false]);
});

test("a non-host fork of a game that is not deception-active still copies the redacted mark", { tags: ["slow"] }, async () => {
  const { room, member } = await redactedRoom({ deception: false });
  await using _room = room;
  const { root, owner, chatId } = { root: room.h.root, owner: room.h.owner, chatId: room.h.chatId };
  await root.services.chat.selfLeave({ principal: owner, chatId });
  const memberFork = await root.services.chat.forkChat({ principal: member, chatId });
  expect(await assistantMarks(room, member, memberFork.chat.id)).toEqual([true]);
});
