import type { ChatMembership } from "#src/ports/chat.ts";

export const sheetOf = (m: ChatMembership): string => m.id;
