import type { RowRef } from "#src/ports/regex.ts";

export interface ChatMembership {
  readonly row: RowRef;
}

export const stays = 1;
