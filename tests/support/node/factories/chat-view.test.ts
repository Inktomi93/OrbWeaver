import { present } from "../../iso/non-empty.ts";
import { expect, test } from "../fixtures.ts";
import { makeChatDetail, makeRedeemInviteResult } from "./chat-view.ts";

test("a default host detail carries the viewer's actual seat in the same room", () => {
  const chat = makeChatDetail();
  expect(chat.participants.filter((seat) => seat.role === "host").map((seat) => [seat.chatId, seat.userId, seat.kind, seat.characterId])).toEqual([
    [chat.id, chat.viewerUserId, "human", null],
  ]);
  const host = chat.participants[0];
  expect(host?.displayName).toBe(host?.handle);
});

test("invite redemption defaults return the viewer's human seat in the joined room", () => {
  const joined = makeRedeemInviteResult();
  const seat = present(joined.chat.participants.find((row) => row.userId === joined.chat.viewerUserId));

  expect(seat.chatId).toBe(joined.chat.id);
  expect(seat.kind).toBe("human");
  expect(seat.characterId).toBeNull();
  expect(seat.activePersonaId).toBeNull();
  expect(seat.displayName).toBe(seat.handle);
  expect(joined.chat.viewerIsHost).toBe(false);

  const selected = makeChatDetail();
  expect(makeRedeemInviteResult({ chat: selected }).chat).toBe(selected);
});
