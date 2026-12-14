import type { RowRef } from "#src/ports/chat.needs.ts";

export interface ChatMembership {
  readonly row: RowRef;
}

export const stays = 1;
