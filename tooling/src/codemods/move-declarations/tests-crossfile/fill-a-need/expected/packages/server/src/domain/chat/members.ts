import type { ChatMembership } from "#src/ports/rpg.needs.ts";

export const idOf = (m: ChatMembership): string => m.id;
