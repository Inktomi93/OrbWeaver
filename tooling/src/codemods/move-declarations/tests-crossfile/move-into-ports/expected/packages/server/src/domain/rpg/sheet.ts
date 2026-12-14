import type { ChatMembership } from "#ports";

export const sheetOf = (m: ChatMembership): string => m.id;
