// The two reads behind the leak-safe reverse-room filter (`verbs/resolve-visible-rooms`): the candidate rooms the
// caller PRESENTLY sits in, and those rooms' present seats with the ids a roster name resolves from. Names arrive
// through the verb's owner reads, and a human seat's handle through its injected op (no `users` join).

import type { Db } from "@orb/db";
import { chatParticipants, chats } from "@orb/db";
import type { CharacterId, ChatId, PersonaId, UserId } from "@orb/kit/ids";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

/** The candidate rooms among `chatIds` in which `userId` holds a PRESENT seat (`leftSeq IS NULL`). */
export async function loadSeatedRooms(
  db: Db,
  userId: UserId,
  chatIds: readonly ChatId[],
): Promise<{ readonly id: ChatId; readonly title: string | null; readonly at: number }[]> {
  return await db
    .select({ id: chats.id, title: chats.title, at: chats.updatedAt })
    .from(chats)
    .innerJoin(chatParticipants, eq(chatParticipants.chatId, chats.id))
    .where(and(inArray(chats.id, [...chatIds]), eq(chatParticipants.userId, userId), isNull(chatParticipants.leftSeq)));
}

/** Every PRESENT seat of `roomIds`, in join order, with its character and its user's ACTIVE persona. */
export async function loadRoomSeats(
  db: Db,
  roomIds: readonly ChatId[],
): Promise<
  { readonly chatId: ChatId; readonly userId: UserId | null; readonly characterId: CharacterId | null; readonly activePersonaId: PersonaId | null }[]
> {
  return await db
    .select({
      chatId: chatParticipants.chatId,
      userId: chatParticipants.userId,
      characterId: chatParticipants.characterId,
      activePersonaId: chatParticipants.activePersonaId,
    })
    .from(chatParticipants)
    .where(and(inArray(chatParticipants.chatId, [...roomIds]), isNull(chatParticipants.leftSeq)))
    .orderBy(asc(chatParticipants.joinSeq));
}
