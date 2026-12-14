import type { ChatMembership } from "#src/ports/chat.ts";

export const idOf = (m: ChatMembership): string => m.id;
