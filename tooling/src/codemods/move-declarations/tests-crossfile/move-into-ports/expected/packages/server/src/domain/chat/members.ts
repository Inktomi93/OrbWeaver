import type { ChatMembership } from "#ports";

export const idOf = (m: ChatMembership): string => m.id;
