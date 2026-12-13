// The stored proof that a character id is a narrator author of one room, for the card frame's author read.
// SECURITY: the id arrives from a caller, so it counts only when this room's canon, at or above the viewer's history
// floor, holds a narrator row stamped with it. The caller also requires the id to be a synthetic group character
// (`ChatOwnerReads.characters`). A seated card, another room's group character and an id no row carries all fail.

import type { HistoryFloorSeq } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { messages } from "@orb/db";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import type { MessageKind } from "@orb/kit/message-author";
import { and, eq, gte } from "drizzle-orm";

const NARRATOR_KIND: MessageKind = "narrator";

/** Whether `characterId` stamps a narrator row of `chatId` the viewer can read. */
export async function stampsNarratorRowOf(db: Db, chatId: ChatId, characterId: CharacterId, floor: HistoryFloorSeq): Promise<boolean> {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.kind, NARRATOR_KIND), eq(messages.characterId, characterId), gte(messages.seq, floor)))
    .limit(1);
  return rows.length > 0;
}
