import type { ChatMembership } from "@orb/contracts/chat";

export const sheetOf = (m: ChatMembership): string => m.id;
