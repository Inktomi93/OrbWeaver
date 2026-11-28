// A member's impersonation draft is model text on its own stream: it runs the member strip, and the host's stays verbatim.
// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/server/src/domain/chat/substrate/member-visibility.ts

import { expect, test } from "@orb/testkit/node";
import type { Room } from "./_held-room.ts";
import { admit, openRoom, SECRET_HEAD, SECRET_TAIL } from "./_held-room.ts";

const CLOSED_SPAN = `<lie character="Witness" truth="${SECRET_HEAD}"/>`;
const OPEN_SPAN = `<lie character="Witness" truth="${SECRET_TAIL}`;
const DRAFT = `I nod. ${CLOSED_SPAN}I wait. ${OPEN_SPAN}`;

async function draftFor(room: Room, principal: Room["host"]): Promise<string> {
  const deltas: string[] = [];
  for await (const { delta } of room.root.services.chat.impersonateStream({ signal: new AbortController().signal, principal, chatId: room.chatId })) {
    deltas.push(delta);
  }
  return deltas.join("");
}

test("a member's impersonation draft holds no hidden bytes; the host's draft is verbatim", async () => {
  await using room = await openRoom();
  const seat = await admit(room, "draft-member");
  room.answerWith(DRAFT);
  expect(await draftFor(room, await room.root.principalFor(seat.id))).toBe("I nod. I wait. ");
  expect(await draftFor(room, room.host)).toBe(DRAFT);
});

// A draft has no committed view to replace it, so the held tail must be settled when the stream ends. A tail that could
// still grow into a hidden open is held mid-stream; when the draft ends there, the commit strip calls it prose.
const NAME_TAIL = "<li";

test("a member's draft that ends on a held name tail keeps the tail; a draft that ends inside a hidden open drops it", async () => {
  await using room = await openRoom();
  const seat = await admit(room, "draft-tail-member");
  const member = await room.root.principalFor(seat.id);
  room.answerWith(`I nod. ${CLOSED_SPAN}I list ${NAME_TAIL}`);
  expect(await draftFor(room, member)).toBe(`I nod. I list ${NAME_TAIL}`);
  room.answerWith(`I nod. ${OPEN_SPAN}`);
  expect(await draftFor(room, member)).toBe("I nod. ");
});
