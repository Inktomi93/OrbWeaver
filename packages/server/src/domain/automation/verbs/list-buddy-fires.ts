// verb: listBuddyFires — the caller's OWN familiar-authored rules' recent fire log, newest first (4573). The
// Den's answer to "did the rule my familiar made actually do anything, and what": the durable fire ledger, never
// a transcript.
//
// IT TAKES NO ID AND HAS NO GUARD, and that is the D18 single-owned posture rather than a missing check: the
// scope IS `principal.userId`, joined through the rule's own owner, so there is no other author's lane to ask
// for and nothing for a gate to refuse. The moment this verb grew an `ownerId` parameter it would need one —
// which is precisely why it does not have one.
//
// 4576 — EACH ROW ALSO NAMES WHERE ITS RULE WATCHES. The rule's own `chatId` is the scope id, and the room is
// resolved through chat's leak-safe reverse-room read (`ResolveVisibleRoomsOp`): present membership only, and
// the naming inputs the client's title chain consumes, because a server-side name would be a second copy of it.
// A room the owner can no longer open is stated as such, never folded into the owner-global `everyChat` case.

import type { BuddyFireRoom, BuddyFireView } from "@orb/contracts/automation";
import type { VisibleRoomRef } from "@orb/contracts/chat";
import type { ChatId } from "@orb/kit/ids";
import type { ListBuddyFiresParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { listFiresForBuddyRules } from "../persistence/fires.ts";

function roomOf(chatId: ChatId | null, rooms: ReadonlyMap<ChatId, VisibleRoomRef>): BuddyFireRoom {
  if (chatId === null) {
    return { scope: "everyChat" };
  }
  const room = rooms.get(chatId);
  return room === undefined ? { scope: "left", chatId } : { scope: "room", room };
}

export function createListBuddyFires(ctx: AutomationContext): AutomationService["listBuddyFires"] {
  return async ({ principal, limit }: ListBuddyFiresParams): Promise<BuddyFireView[]> => {
    const rows = await listFiresForBuddyRules(ctx.db, principal.userId, limit);
    const chatIds = [...new Set(rows.flatMap((row) => (row.chatId === null ? [] : [row.chatId])))];
    const visible = chatIds.length === 0 ? [] : await ctx.resolveVisibleRooms(principal, chatIds);
    const rooms = new Map<ChatId, VisibleRoomRef>(visible.map((room) => [room.id, room]));
    return rows.map(({ chatId, ...fire }) => ({ ...fire, room: roomOf(chatId, rooms) }));
  };
}
