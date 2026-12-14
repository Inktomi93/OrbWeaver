import type { ChatMembership } from "@orb/contracts/chat";

export const idOf = (m: ChatMembership): string => m.id;
