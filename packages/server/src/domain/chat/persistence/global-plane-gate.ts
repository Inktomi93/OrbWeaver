import type { Db } from "@orb/db";
import { chats } from "@orb/db";
import type { ChatId, PersonaId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";

/** The two room facts the host's global plane gates on, in one read: whether another human ever held a seat in the
 *  room or a room it was copied from, and the room's pin (null when there is none). */
export async function loadGlobalPlaneGate(
  db: Db,
  chatId: ChatId,
): Promise<{ readonly everShared: boolean; readonly anchorPersonaId: PersonaId | null } | undefined> {
  const [row] = await db.select({ everShared: chats.everShared, anchorPersonaId: chats.anchorPersonaId }).from(chats).where(eq(chats.id, chatId)).limit(1);
  return row;
}
