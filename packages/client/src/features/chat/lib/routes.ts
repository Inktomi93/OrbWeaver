import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import type { ChatId } from "@orb/kit/ids";

/** The download URL of one chat's export, before its `?format=` query. */
export function exportChatPath(chatId: ChatId): string {
  return PORTABILITY_ROUTES.exportChat.replace(":chatId", chatId);
}
