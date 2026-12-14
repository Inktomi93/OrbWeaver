import type { CardRef } from "#src/ports/character.ts";

export interface ChatMembership {
  readonly card: CardRef;
}

export const stays = 1;
